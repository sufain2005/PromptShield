import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { apiErrorResponse } from "@/lib/http";
import { MODEL_PRICING_TABLE } from "@/lib/pricing";
import { requireConsolePermission } from "@/lib/session";

export async function GET(req: NextRequest) {
  try {
    const orgId = req.nextUrl.searchParams.get("orgId");
    const ctx = await requireConsolePermission({ permission: "org:read", organizationId: orgId });

    const [environments, ledgers] = await Promise.all([
      prisma.environment.findMany({
        where: { organizationId: ctx.activeOrgId },
        include: { application: { select: { name: true } } },
      }),
      prisma.usageLedger.findMany({
        where: { organizationId: ctx.activeOrgId },
        orderBy: { dateKey: "desc" },
        take: 60,
      }),
    ]);

    return NextResponse.json({
      environments,
      ledgers,
      pricingTable: Object.values(MODEL_PRICING_TABLE),
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
