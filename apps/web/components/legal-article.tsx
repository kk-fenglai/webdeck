import { Fragment } from "react";
import type { InlineNode, LegalBlock, LegalDocument } from "@/lib/legal";

function Inlines({ nodes }: { nodes: InlineNode[] }) {
  return (
    <>
      {nodes.map((node, i) => {
        switch (node.type) {
          case "strong":
            return <strong key={i} className="font-semibold text-text">{node.text}</strong>;
          case "code":
            return <code key={i} className="rounded bg-surface px-1.5 py-0.5 font-mono text-[0.9em]">{node.text}</code>;
          case "link":
            return (
              <a key={i} href={node.href} target="_blank" rel="noopener noreferrer" className="link">
                {node.text}
              </a>
            );
          default:
            return <Fragment key={i}>{node.text}</Fragment>;
        }
      })}
    </>
  );
}

function Block({ block }: { block: LegalBlock }) {
  switch (block.type) {
    case "heading":
      return block.level === 2
        ? <h2 className="mt-10 text-[19px] font-semibold leading-8">{block.text}</h2>
        : <h3 className="mt-6 text-[16px] font-semibold leading-7">{block.text}</h3>;
    case "paragraph":
      return <p className="mt-4 text-[16px] leading-[1.75]"><Inlines nodes={block.inlines} /></p>;
    case "list":
      return (
        <ul className="mt-4 list-disc space-y-2 pl-5 text-[16px] leading-[1.75]">
          {block.items.map((item, i) => <li key={i}><Inlines nodes={item} /></li>)}
        </ul>
      );
    case "table":
      return (
        <div className="mt-5 overflow-x-auto rounded-2xl border border-line">
          <table className="w-full min-w-[420px] border-collapse text-left text-[15px] leading-[1.6]">
            <thead>
              <tr className="border-b border-line bg-surface">
                {block.headers.map((cell, i) => (
                  <th key={i} className="px-4 py-3 font-semibold text-text"><Inlines nodes={cell} /></th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r} className="border-b border-line last:border-b-0">
                  {row.map((cell, c) => (
                    <td key={c} className="px-4 py-3 align-top text-text"><Inlines nodes={cell} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

export function LegalArticle({ doc }: { doc: LegalDocument }) {
  return (
    <article className="pt-8 sm:pt-12">
      <h1 className="text-[28px] font-semibold leading-[1.3] sm:text-[34px]">{doc.title}</h1>
      {doc.effectiveDate && <p className="mt-3 text-sm text-muted">{doc.effectiveDate}</p>}
      <div className="mt-6">
        {doc.blocks.map((block, i) => <Block key={i} block={block} />)}
      </div>
    </article>
  );
}
