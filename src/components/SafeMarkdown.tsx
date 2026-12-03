import React from "react";

/**
 * Renders untrusted Markdown safely into React nodes without dangerouslySetInnerHTML.
 * - Active HTML tags are rendered as literal escaped text.
 * - External Markdown images (![alt](url)) are explicitly blocked and never loaded.
 * - Links allow only http:/https: schemes and open with rel="noopener noreferrer".
 */
export function SafeMarkdown({ content }: { content: string }) {
  const sanitizedLines = content
    .replace(/!\[([^\]]*)\]\((https?:\/\/[^)]+)\)/gi, "[External image loading disabled: $1]")
    .split(/\r?\n/);

  return (
    <div className="space-y-2 text-sm leading-relaxed text-slate-800 break-words">
      {sanitizedLines.map((line, index) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <div key={index} className="h-1" aria-hidden="true" />;
        }
        if (trimmed.startsWith("### ")) {
          return (
            <h3 key={index} className="text-sm font-semibold text-slate-900">
              {renderInline(trimmed.slice(4))}
            </h3>
          );
        }
        if (trimmed.startsWith("## ")) {
          return (
            <h2 key={index} className="text-base font-semibold text-slate-900">
              {renderInline(trimmed.slice(3))}
            </h2>
          );
        }
        if (trimmed.startsWith("# ")) {
          return (
            <h1 key={index} className="text-lg font-bold text-slate-900">
              {renderInline(trimmed.slice(2))}
            </h1>
          );
        }
        if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
          return (
            <p key={index} className="pl-4">
              • {renderInline(trimmed.slice(2))}
            </p>
          );
        }
        return <p key={index}>{renderInline(line)}</p>;
      })}
    </div>
  );
}

function renderInline(text: string): React.ReactNode[] {
  const tokens = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g);
  return tokens.map((token, idx) => {
    if (token.startsWith("`") && token.endsWith("`") && token.length > 2) {
      return (
        <code key={idx} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-900">
          {token.slice(1, -1)}
        </code>
      );
    }
    if (token.startsWith("**") && token.endsWith("**") && token.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {token.slice(2, -2)}
        </strong>
      );
    }
    const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch) {
      const [, label, rawUrl] = linkMatch;
      const safe = /^https?:\/\//i.test(rawUrl.trim());
      if (!safe) {
        return (
          <span key={idx} className="text-rose-700">
            [Unsafe link scheme blocked: {label}]
          </span>
        );
      }
      return (
        <a
          key={idx}
          href={rawUrl.trim()}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-indigo-700 underline hover:text-indigo-900"
        >
          {label}
        </a>
      );
    }
    return <React.Fragment key={idx}>{token}</React.Fragment>;
  });
}
