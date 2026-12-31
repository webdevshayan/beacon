import { put } from "@vercel/blob";
import { eq } from "drizzle-orm";
import { getSessionContext } from "@/lib/session";
import { loadOwnedReport } from "@/lib/report-data";
import { BLOB_READ_WRITE_TOKEN, HAS_BLOB_TOKEN } from "@/lib/env";
import { ensureDb, getDb } from "@/db";
import { reports } from "@/db/schema";
import { recordLedger } from "@/engine/ledger";

/**
 * GET /api/reports/{id}/pdf — nodejs runtime (@react-pdf/renderer), docs/api.md #3.
 * Session + ownership required (S9): reports.workspace_id must equal the
 * session workspace, else 404. Renders from the SAME report-data loader as
 * the web view. Blob path only when the token exists and ONLY after the auth
 * check; otherwise streams inline (graceful degradation, #28). Budget: 30s.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const startedAt = Date.now();
  const session = await getSessionContext();
  if (!session?.workspace) {
    return Response.json({ ok: false, error: "unauthenticated" }, { status: 401 });
  }
  const { id } = await ctx.params;
  const report = await loadOwnedReport(session.workspace.id, id);
  if (!report) {
    return Response.json({ ok: false, error: "not found" }, { status: 404 }); // foreign/nonexistent: indistinguishable (S9)
  }

  try {
    const { renderToBuffer, Document, Page, Text, View, StyleSheet } = await import("@react-pdf/renderer");

    const styles = StyleSheet.create({
      page: { padding: 36, fontSize: 11, color: "#0f172a", fontFamily: "Helvetica" },
      h1: { fontSize: 20, marginBottom: 6, fontFamily: "Helvetica-Bold" },
      meta: { fontSize: 10, color: "#64748b", marginBottom: 18 },
      h2: { fontSize: 14, marginTop: 14, marginBottom: 8, fontFamily: "Helvetica-Bold" },
      row: { flexDirection: "row", paddingVertical: 5, borderBottomWidth: 1, borderBottomColor: "#e2e8f0" },
      colRank: { width: 40 },
      colDomain: { flexGrow: 1 },
      colSov: { width: 70 },
      colHits: { width: 80 },
      link: { fontSize: 9, color: "#0369a1" },
      footer: { fontSize: 9, color: "#64748b", marginTop: 24 },
    });

    const doc = (
      <Document title={report.title} author="Beacon">
        <Page size="A4" style={styles.page}>
          <Text style={styles.h1}>{report.title}</Text>
          <Text style={styles.meta}>
            {report.workspaceName} · {new Date(report.generatedAt).toISOString().slice(0, 10)} · {report.queryCount} queries · run {report.runKey}
          </Text>

          <Text style={styles.h2}>Share of voice</Text>
          <View style={styles.row}>
            <Text style={styles.colRank}>#</Text>
            <Text style={styles.colDomain}>Domain</Text>
            <Text style={styles.colSov}>SOV</Text>
            <Text style={styles.colHits}>Cited in</Text>
          </View>
          {report.rows.map((row) => (
            <View key={row.domain} style={styles.row}>
              <Text style={styles.colRank}>{row.rank}</Text>
              <Text style={styles.colDomain}>{row.domain}</Text>
              <Text style={styles.colSov}>{Math.round(row.sov * 100)}%</Text>
              <Text style={styles.colHits}>{`${row.hits}/${row.total}`}</Text>
            </View>
          ))}

          {report.citations.length > 0 ? (
            <>
              <Text style={styles.h2}>What AI search actually cites</Text>
              {report.citations.map((c) => (
                <Text key={c.url} style={styles.link} break={false}>
                  {c.matchedDomains.length > 0 ? `[${c.matchedDomains.join(", ")}] ` : ""}
                  {c.url}
                </Text>
              ))}
            </>
          ) : null}

          <Text style={styles.footer}>
            Measured with perplexity/sonar citations. Raw responses are stored verbatim; any score is recomputable without another API call.
          </Text>
        </Page>
      </Document>
    );

    const buffer = await renderToBuffer(doc);
    const elapsed = Date.now() - startedAt;

    // Blob path: only after the auth check; only when the token exists (#28).
    if (HAS_BLOB_TOKEN && report.pdfStatus !== "stored") {
      const blob = await put(`reports/${report.slug}.pdf`, buffer, {
        access: "public",
        contentType: "application/pdf",
        token: BLOB_READ_WRITE_TOKEN,
      });
      await ensureDb();
      const db = getDb();
      await db
        .update(reports)
        .set({ pdfStatus: "stored", pdfUrl: blob.url, pdfBlobKey: blob.pathname })
        .where(eq(reports.id, report.reportId));
      await recordLedger({
        workspaceId: session.workspace.id,
        runId: null,
        kind: "pdf",
        model: "local",
        costUsdMicros: 0,
      });
      return new Response(null, { status: 302, headers: { location: blob.url, "cache-control": "private, no-store" } });
    }

    await ensureDb();
    const db = getDb();
    await db.update(reports).set({ pdfStatus: "inline" }).where(eq(reports.id, report.reportId));
    await recordLedger({ workspaceId: session.workspace.id, runId: null, kind: "pdf", model: "local", costUsdMicros: 0 });

    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="beacon-${report.slug}.pdf"`,
        "cache-control": "private, no-store",
        "x-generation-ms": String(elapsed),
      },
    });
  } catch (err) {
    await ensureDb();
    const db = getDb();
    await db.update(reports).set({ pdfStatus: "failed" }).where(eq(reports.id, report.reportId));
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message.slice(0, 200) : "pdf failed" },
      { status: 500 },
    );
  }
}
