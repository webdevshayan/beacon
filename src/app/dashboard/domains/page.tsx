import { PageHeader, Card, Badge, EmptyState } from "@/components/ui/primitives";
import { ActionForm, HiddenIdForm } from "@/components/forms/ActionForm";
import { addDomain, removeDomain, addCompetitor, removeCompetitor } from "@/actions/domains";
import { addQuery, deactivateQuery } from "@/actions/queries";
import { listDomains, listCompetitors, listQueries } from "@/db/queries/tenants";
import { requireWorkspace } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function DomainsPage() {
  const ws = await requireWorkspace();
  const [domainRows, competitorRows, queryRows] = await Promise.all([
    listDomains(ws.id),
    listCompetitors(ws.id),
    listQueries(ws.id),
  ]);

  return (
    <div className="space-y-8">
      <PageHeader title="Domains" />

      <Card>
        <h2 className="mb-3 font-semibold text-slate-200">Your domain</h2>
        {domainRows.length === 0 ? (
          <EmptyState title="No domains watched yet" hint="Add your primary domain below." />
        ) : (
          <ul className="divide-y divide-slate-800">
            {domainRows.map((d) => (
              <li key={d.id} className="flex items-center justify-between py-2">
                <span className="flex items-center gap-2">
                  {d.host} {d.isPrimary === 1 ? <Badge tone="sky">primary</Badge> : null}
                </span>
                <HiddenIdForm action={removeDomain} id={d.id} submitLabel="remove" />
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4">
          <ActionForm action={addDomain} fields={[{ name: "host", placeholder: "acme.com" }]} submitLabel="Add domain" inline />
        </div>
      </Card>

      <Card>
        <h2 className="mb-3 font-semibold text-slate-200">Competitors</h2>
        {competitorRows.length === 0 ? (
          <EmptyState title="No competitors yet" hint="Add up to 5 competitor domains." />
        ) : (
          <ul className="divide-y divide-slate-800">
            {competitorRows.map((c) => (
              <li key={c.id} className="flex items-center justify-between py-2">
                <span>
                  {c.host}
                  {c.label ? <span className="ml-2 text-sm text-slate-500">{c.label}</span> : null}
                </span>
                <HiddenIdForm action={removeCompetitor} id={c.id} submitLabel="remove" />
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4">
          <ActionForm
            action={addCompetitor}
            fields={[
              { name: "host", placeholder: "competitor.com" },
              { name: "label", placeholder: "Label (optional)" },
            ]}
            submitLabel="Add competitor"
            inline
          />
        </div>
      </Card>

      <Card>
        <h2 className="mb-3 font-semibold text-slate-200">Queries</h2>
        {queryRows.length === 0 ? (
          <EmptyState title="No queries yet" hint="Templates must contain {category} or {city}." />
        ) : (
          <ul className="divide-y divide-slate-800">
            {queryRows.map((q) => (
              <li key={q.id} className="flex items-center justify-between py-2">
                <span className="flex items-center gap-2">
                  <code className="text-sky-300">{q.template}</code>
                  {q.active === 0 ? <Badge tone="slate">inactive</Badge> : null}
                </span>
                {q.active === 1 ? <HiddenIdForm action={deactivateQuery} id={q.id} submitLabel="deactivate" /> : null}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4">
          <ActionForm
            action={addQuery}
            fields={[
              { name: "template", placeholder: "best {category} in {city}" },
              { name: "category", placeholder: "category (optional)" },
              { name: "city", placeholder: "city (optional)" },
            ]}
            submitLabel="Add query"
            inline
          />
        </div>
      </Card>
    </div>
  );
}
