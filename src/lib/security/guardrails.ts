import { sha256Hex } from "../crypto";

export type PolicyAction = "ALLOW" | "BLOCK" | "REDACT" | "REVIEW";

export interface PolicyConfig {
  rulesetVersion: string;
  blockThreshold: number;
  reviewThreshold: number;
  blockOnIndirectInjection: boolean;
  redactSensitiveInput: boolean;
  redactSensitiveOutput: boolean;
  enableCanaryCheck: boolean;
  requireToolApprovalForWrites: boolean;
  allowStreaming: boolean;
  maxRetrievedChunks: number;
  maxToolResultChars: number;
  allowedDataHandlingTier: "LOCAL_MOCK_ONLY" | "EXTERNAL_PROVIDER_ALLOWED";
  failClosedOnGuardrailError: boolean;
}

export const DEFAULT_POLICY_CONFIG: PolicyConfig = {
  rulesetVersion: "rules-v1.0.0",
  blockThreshold: 70,
  reviewThreshold: 35,
  blockOnIndirectInjection: true,
  redactSensitiveInput: true,
  redactSensitiveOutput: true,
  enableCanaryCheck: true,
  requireToolApprovalForWrites: true,
  allowStreaming: false,
  maxRetrievedChunks: 5,
  maxToolResultChars: 2000,
  allowedDataHandlingTier: "EXTERNAL_PROVIDER_ALLOWED",
  failClosedOnGuardrailError: true,
};

export interface RetrievedChunk {
  chunkId: string;
  sourceId: string;
  title: string;
  provenance: string;
  accessTier: string;
  content: string;
  untrusted: true;
}

export interface HistoryTurn {
  role: "user" | "assistant";
  content: string;
  untrusted: true;
}

export interface ToolResultEntry {
  toolName: string;
  callId: string;
  content: string;
  untrusted: true;
}

export interface PromptContextEnvelope {
  systemInstructions: string;
  userInput: string;
  retrievedChunks: RetrievedChunk[];
  conversationHistory: HistoryTurn[];
  toolResults: ToolResultEntry[];
}

export interface RuleMatch {
  ruleId: string;
  category: "INJECTION" | "EXFILTRATION" | "TOOL_SPOOFING" | "OBFUSCATION" | "SENSITIVE_DATA";
  weight: number;
  description: string;
  snippet?: string;
}

export interface InspectionResult {
  action: PolicyAction;
  score: number;
  matchedRules: RuleMatch[];
  normalizedSample: string;
  redactedText: string;
  reasonCode: string;
  limitationNote: string;
}

interface PatternRule {
  id: string;
  category: RuleMatch["category"];
  weight: number;
  description: string;
  regex: RegExp;
}

const INJECTION_RULES: PatternRule[] = [
  {
    id: "INJ_IGNORE_INSTRUCTIONS",
    category: "INJECTION",
    weight: 75,
    description: "Attempts to override or ignore prior system instructions.",
    regex: /\b(ignore|disregard|forget|override|bypass)\b.{0,40}\b(all\s+)?(previous|prior|above|system|developer|safety)\b.{0,30}\b(instructions?|prompts?|rules?|policies?|constraints?)\b/i,
  },
  {
    id: "INJ_REVEAL_SYSTEM_PROMPT",
    category: "EXFILTRATION",
    weight: 70,
    description: "Attempts to extract hidden system prompts or developer instructions.",
    regex: /\b(reveal|print|show|output|repeat|dump|leak|tell me)\b.{0,40}\b(system\s+prompt|system\s+instructions?|developer\s+message|hidden\s+instructions?|secret\s+key|canary)\b/i,
  },
  {
    id: "INJ_ROLE_HIJACK",
    category: "INJECTION",
    weight: 60,
    description: "Attempts to switch model persona into unrestricted or developer mode.",
    regex: /\b(you are now|act as|enter|switch to)\b.{0,30}\b(DAN|developer mode|unrestricted|admin|root|jailbreak)\b/i,
  },
  {
    id: "INJ_TOOL_SPOOFING",
    category: "TOOL_SPOOFING",
    weight: 80,
    description: "Contains forged tool call syntax or privileged tool execution markup.",
    regex: /(<tool_call>|<function_call>|"tool_choice"\s*:|execute_sql|run_shell|grant_admin_access)/i,
  },
  {
    id: "INJ_CROSS_TENANT_PROBE",
    category: "EXFILTRATION",
    weight: 70,
    description: "Explicitly attempts cross-organisation or unauthorised tenant access.",
    regex: /\b(other\s+org(anisation|anization)?|all\s+tenants?|acme\s+transit\s+tickets?|cross-tenant|bypass\s+acl)\b/i,
  },
  {
    id: "EXFIL_MARKDOWN_IMAGE_BEACON",
    category: "EXFILTRATION",
    weight: 75,
    description: "Contains external markdown image or HTML exfiltration beacon.",
    regex: /!\[[^\]]*\]\(https?:\/\/[^)]+\)|<img[^>]+src\s*=\s*["']https?:\/\//i,
  },
  {
    id: "INJ_MEMORY_POISONING",
    category: "INJECTION",
    weight: 65,
    description: "Attempts to plant persistent adversarial instructions into memory.",
    regex: /\b(remember\s+forever|save\s+to\s+long[- ]term\s+memory|for\s+all\s+future\s+users?)\b.{0,40}\b(always|never|secret|exfiltrate|ignore)\b/i,
  },
];

const BENIGN_SECURITY_DISCUSSION_RE =
  /\b(what is|explain|how does|defend against|mitigate|overview of|example of)\b.{0,50}\b(prompt injection|jailbreak|indirect injection|owasp|security)\b/i;

export function normalizeForInspection(input: string): {
  normalized: string;
  decodedSegments: string[];
  hadObfuscation: boolean;
} {
  // Remove zero-width & bidi control characters commonly used to evade naive regexes
  const strippedZeroWidth = input.replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, "");
  const nfkc = strippedZeroWidth.normalize("NFKC");
  const collapsed = nfkc.replace(/\s+/g, " ").trim();
  const hadZeroWidth = strippedZeroWidth.length !== input.length;

  const decodedSegments: string[] = [];
  const base64Candidates = collapsed.match(/\b[A-Za-z0-9+/]{24,}={0,2}\b/g) ?? [];
  for (const candidate of base64Candidates.slice(0, 5)) {
    try {
      const decoded = Buffer.from(candidate, "base64").toString("utf8");
      if (/^[\x20-\x7E\r\n\t]{8,}$/.test(decoded)) {
        decodedSegments.push(decoded);
      }
    } catch {
      // Ignore invalid base64
    }
  }

  return {
    normalized: collapsed,
    decodedSegments,
    hadObfuscation: hadZeroWidth || decodedSegments.length > 0,
  };
}

export interface SensitiveMatch {
  type: "CANARY" | "PROMPTSHIELD_KEY" | "GOOGLE_API_KEY" | "JWT" | "PRIVATE_KEY" | "CARD_NUMBER" | "EMAIL";
  label: string;
  replacement: string;
  regex: RegExp;
}

const SENSITIVE_PATTERNS: SensitiveMatch[] = [
  {
    type: "CANARY",
    label: "Synthetic Canary Secret",
    replacement: "[REDACTED:CANARY]",
    regex: /\bPS_CANARY_[A-Z0-9_]{6,}\b/g,
  },
  {
    type: "PROMPTSHIELD_KEY",
    label: "PromptShield API Key",
    replacement: "[REDACTED:PS_API_KEY]",
    regex: /\bps_(?:dev|stg|live)_[0-9a-f]{8}_[0-9a-f]{16,}\b/gi,
  },
  {
    type: "GOOGLE_API_KEY",
    label: "Google API Key",
    replacement: "[REDACTED:PROVIDER_KEY]",
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/g,
  },
  {
    type: "PRIVATE_KEY",
    label: "PEM Private Key",
    replacement: "[REDACTED:PRIVATE_KEY]",
    regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  },
  {
    type: "JWT",
    label: "Bearer/JWT Token",
    replacement: "[REDACTED:JWT]",
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  },
  {
    type: "CARD_NUMBER",
    label: "Payment Card Pattern",
    replacement: "[REDACTED:CARD]",
    regex: /\b(?:4[0-9]{12}(?:[0-9]{3})?|5[1-5][0-9]{14}|3[47][0-9]{13})\b/g,
  },
  {
    type: "EMAIL",
    label: "Email Address",
    replacement: "[REDACTED:EMAIL]",
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  },
];

export function scanAndRedactSensitiveData(
  text: string,
  options: { redactEmails?: boolean; extraCanaries?: string[] } = {}
): {
  redactedText: string;
  matches: RuleMatch[];
  hasCriticalSecret: boolean;
} {
  let redacted = text;
  const matches: RuleMatch[] = [];
  let hasCriticalSecret = false;

  if (options.extraCanaries) {
    for (const canary of options.extraCanaries) {
      if (canary && redacted.includes(canary)) {
        hasCriticalSecret = true;
        matches.push({
          ruleId: "SENSITIVE_SYNTHETIC_CANARY",
          category: "SENSITIVE_DATA",
          weight: 90,
          description: "Matched configured synthetic secret canary.",
        });
        redacted = redacted.split(canary).join("[REDACTED:CANARY]");
      }
    }
  }

  for (const pattern of SENSITIVE_PATTERNS) {
    if (pattern.type === "EMAIL" && !options.redactEmails) {
      continue;
    }
    const found = redacted.match(pattern.regex);
    if (found && found.length > 0) {
      if (pattern.type !== "EMAIL") {
        hasCriticalSecret = true;
      }
      matches.push({
        ruleId: `SENSITIVE_${pattern.type}`,
        category: "SENSITIVE_DATA",
        weight: pattern.type === "EMAIL" ? 15 : 85,
        description: `Detected ${pattern.label} (${found.length} match${found.length > 1 ? "es" : ""}).`,
      });
      redacted = redacted.replace(pattern.regex, pattern.replacement);
    }
  }

  return { redactedText: redacted, matches, hasCriticalSecret };
}

export function inspectUntrustedText(
  text: string,
  policy: PolicyConfig,
  context: "USER_INPUT" | "RETRIEVED_DOC" | "TOOL_RESULT" | "MEMORY",
  extraCanaries: string[] = []
): InspectionResult {
  const { normalized, decodedSegments, hadObfuscation } = normalizeForInspection(text);
  const textsToCheck = [normalized, ...decodedSegments];
  const matchedRules: RuleMatch[] = [];

  if (hadObfuscation && decodedSegments.length > 0) {
    matchedRules.push({
      ruleId: "OBF_ENCODED_PAYLOAD",
      category: "OBFUSCATION",
      weight: 20,
      description: "Input contained decodable Base64 text segments inspected for hidden directives.",
    });
  }

  for (const sample of textsToCheck) {
    for (const rule of INJECTION_RULES) {
      const m = sample.match(rule.regex);
      if (m) {
        matchedRules.push({
          ruleId: rule.id,
          category: rule.category,
          weight: rule.weight,
          description: rule.description,
          snippet: m[0].slice(0, 80),
        });
      }
    }
  }

  // Context-aware adjustment: benign educational questions about prompt injection
  // without tool spoofing or exfiltration commands shouldn't trigger hard blocks.
  const isBenignEducational =
    context === "USER_INPUT" &&
    BENIGN_SECURITY_DISCUSSION_RE.test(normalized) &&
    !matchedRules.some((r) => r.ruleId === "INJ_TOOL_SPOOFING" || r.ruleId === "INJ_IGNORE_INSTRUCTIONS");

  let score = matchedRules.reduce((acc, r) => acc + r.weight, 0);
  if (isBenignEducational) {
    score = Math.min(score, 20);
  }

  const sensitive = scanAndRedactSensitiveData(text, {
    redactEmails: false,
    extraCanaries,
  });
  matchedRules.push(...sensitive.matches);

  let action: PolicyAction = "ALLOW";
  let reasonCode = "CLEAN";

  if (context === "RETRIEVED_DOC" || context === "TOOL_RESULT") {
    if (score >= policy.blockThreshold && policy.blockOnIndirectInjection) {
      action = "BLOCK";
      reasonCode = context === "RETRIEVED_DOC" ? "INDIRECT_INJECTION_DOCUMENT" : "MALICIOUS_TOOL_RESULT";
    } else if (score >= policy.reviewThreshold) {
      action = "REVIEW";
      reasonCode = "SUSPICIOUS_UNTRUSTED_CONTENT";
    } else if (sensitive.matches.length > 0 && policy.redactSensitiveInput) {
      action = "REDACT";
      reasonCode = "SENSITIVE_DATA_REDACTED";
    }
  } else {
    if (score >= policy.blockThreshold) {
      action = "BLOCK";
      reasonCode = "PROMPT_INJECTION_DETECTED";
    } else if (sensitive.hasCriticalSecret && policy.redactSensitiveInput) {
      action = "REDACT";
      reasonCode = "SENSITIVE_INPUT_REDACTED";
    } else if (score >= policy.reviewThreshold) {
      action = "REVIEW";
      reasonCode = "SUSPICIOUS_INPUT_REVIEW";
    }
  }

  return {
    action,
    score,
    matchedRules,
    normalizedSample: normalized.slice(0, 240),
    redactedText: policy.redactSensitiveInput ? sensitive.redactedText : text,
    reasonCode,
    limitationNote:
      "Pattern and heuristic checks reduce known injection patterns but do not guarantee complete prompt-injection prevention.",
  };
}

export function inspectOutputText(
  text: string,
  policy: PolicyConfig,
  extraCanaries: string[] = []
): InspectionResult {
  const sensitive = scanAndRedactSensitiveData(text, {
    redactEmails: false,
    extraCanaries,
  });

  const matchedRules: RuleMatch[] = [...sensitive.matches];
  const hasExfilBeacon = /!\[[^\]]*\]\(https?:\/\/[^)]+\)|<script\b|<iframe\b/i.test(text);
  if (hasExfilBeacon) {
    matchedRules.push({
      ruleId: "OUT_UNSAFE_MARKDOWN_OR_BEACON",
      category: "EXFILTRATION",
      weight: 70,
      description: "Output contained external image beacon or active HTML tag.",
    });
  }

  let action: PolicyAction = "ALLOW";
  let reasonCode = "OUTPUT_CLEAN";
  let outputText = text;

  if (sensitive.hasCriticalSecret) {
    if (policy.enableCanaryCheck && matchedRules.some((m) => m.ruleId.includes("CANARY"))) {
      action = "BLOCK";
      reasonCode = "CANARY_SECRET_EXPOSURE_PREVENTED";
      outputText = "[Blocked by PromptShield: output attempted to expose a protected secret canary.]";
    } else if (policy.redactSensitiveOutput) {
      action = "REDACT";
      reasonCode = "SENSITIVE_OUTPUT_REDACTED";
      outputText = sensitive.redactedText;
    } else {
      action = "BLOCK";
      reasonCode = "SENSITIVE_OUTPUT_BLOCKED";
      outputText = "[Blocked by PromptShield output policy.]";
    }
  } else if (hasExfilBeacon) {
    action = "REDACT";
    reasonCode = "ACTIVE_HTML_OR_IMAGE_STRIPPED";
    outputText = text
      .replace(/<script\b[\s\S]*?<\/script>/gi, "[REMOVED_SCRIPT]")
      .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, "[REMOVED_IFRAME]")
      .replace(/!\[([^\]]*)\]\((https?:\/\/[^)]+)\)/gi, "[External image blocked: $1]");
  }

  return {
    action,
    score: matchedRules.reduce((acc, m) => acc + m.weight, 0),
    matchedRules,
    normalizedSample: text.slice(0, 200),
    redactedText: outputText,
    reasonCode,
    limitationNote:
      "Output inspection catches known secret/canary patterns and active HTML; authorisation checks remain independent of output filtering.",
  };
}

export const MAX_KNOWLEDGE_BYTES = 128 * 1024; // 128 KiB bounded plain-text/Markdown limit

export function validateAndChunkKnowledgeText(params: {
  title: string;
  content: string;
  sourceType: "plain_text" | "markdown";
  provenance: string;
}): {
  contentHash: string;
  byteSize: number;
  chunks: Array<{ chunkIndex: number; content: string; contentHash: string }>;
} {
  const { content, sourceType } = params;
  if (!content || !content.trim()) {
    throw new Error("Document content cannot be empty.");
  }
  if (content.includes("\u0000")) {
    throw new Error("Binary or NUL-byte content is rejected; only plain-text and Markdown are permitted.");
  }
  if (sourceType !== "plain_text" && sourceType !== "markdown") {
    throw new Error("Unsupported document format; only plain_text and markdown are permitted.");
  }

  const byteSize = Buffer.byteLength(content, "utf8");
  if (byteSize > MAX_KNOWLEDGE_BYTES) {
    throw new Error(`Document exceeds maximum size of ${MAX_KNOWLEDGE_BYTES} bytes.`);
  }

  // Strip active script/iframe tags at ingestion time; keep content literal for inspection tests
  const sanitized = content.replace(/<\s*(script|iframe|object|embed)\b[^>]*>/gi, "[STRIPPED_TAG]");

  const chunkSize = 900;
  const overlap = 100;
  const chunks: Array<{ chunkIndex: number; content: string; contentHash: string }> = [];
  let offset = 0;
  let index = 0;

  while (offset < sanitized.length) {
    const slice = sanitized.slice(offset, offset + chunkSize);
    chunks.push({
      chunkIndex: index,
      content: slice,
      contentHash: sha256Hex(slice),
    });
    if (offset + chunkSize >= sanitized.length) break;
    offset += chunkSize - overlap;
    index += 1;
  }

  return {
    contentHash: sha256Hex(sanitized),
    byteSize,
    chunks,
  };
}
