# Takes each part of the fix out in turn. Every one must turn a test red. undo.py <part> of 3
import subprocess, sys
P='apps/web/lib/ai/protect.ts';T='apps/web/lib/ai/translate.ts';U='apps/web/lib/slides/untranslated.ts';A='apps/web/app/(admin)/slides/actions.ts';V='apps/web/app/(studio)/slides/[id]/translations-panel.tsx';S='apps/web/lib/studio-kinds.ts'
M=[
("markers not compared",P,' || markers(answer) !== markers(sent)',''),
("only the number of markers",P,'.sort().join(" ")','.length'),
("order matters",P,'.sort().join(" ")','.join(" ")'),
("repeats not seen",P,'(text.match(/⟦\\d+⟧|[⟦⟧]/g) ?? []).sort()','[...new Set(text.match(/⟦\\d+⟧|[⟦⟧]/g) ?? [])].sort()'),
("broken marker not seen",P,'|[⟦⟧]/g','/g'),
("empty answer taken",P,'!answer?.trim() ||','answer === undefined ||'),
("numbers alone are told",P,'sent.replace(MARKER, "").trim() !== ""','sent !== ""'),
("only \\n ends a line",T,'/\\r\\n?|\\n/','"\\n"'),
("line separators",T,'>\\s+)?)([^]*)$/)','>\\s+)?)(.*)$/)'),
("??? sent",T,' || NOTES.test(line)',''),
("nothing told",T,'untranslated.push(id);',';'),
("draft not compared",U,' || mark !== markOf(markdown)',''),
("any language",U,'right && left.delete(lang)','right'),
("any place",U,'id < texts.length && ',''),
("any order",U,' && (i === 0 || id > at[i - 1])',''),
("other spelling",U,'at.join(".") === list && ',''),
("any count",U,'count <= texts.length && ',''),
("too few places",U,' && at.length === Math.min(count, SHOWN)',''),
("all in the address",U,'texts.slice(0, SHOWN)','texts'),
("not cut",U,'chars.length > LONGEST','false'),
("Markdown shown",U,'.replace(/\\*\\*|`|\\\\(?=\\|)/g, "")',''),
("one language not told",A,'{ done: lang, ...untranslatedQuery(deck.markdown, [result]) }','{ done: lang }'),
("all languages not told",A,'{ done: "all", ...untranslatedQuery(deck.markdown, results) }','{ done: "all" }'),
("failure hides the others",A,'languagesFailed(id, result, untranslatedQuery(deck.markdown, results))','languagesFailed(id, result)'),
("rest not counted",V,'count > first.length &&','false &&'),
("said again after loading",S,'"untranslated", ',''),
]

def red():
    out = subprocess.run(['timeout', '90', 'node', '--no-wasm-code-gc', '--import', 'tsx', '--test', '--test-reporter=tap', 'apps/web/lib/ai/translate-numbers.test.ts', 'apps/web/lib/studio-kinds.test.ts'], capture_output=True, text=True)
    names = [l.strip().split(' - ', 1)[1] for l in out.stdout.splitlines() if l.strip().startswith('not ok ')]
    return out.returncode, [n for n in names if not n.endswith('.ts')]

part = int(sys.argv[1]); mine = M[part::3]; got = 0
code, names = red(); print('nothing taken out:', code, names)
if code: sys.exit(1)
for name, f, a, b in mine:
    s = open(f).read()
    assert s.count(a) == 1, (name, s.count(a))
    open(f, 'w').write(s.replace(a, b)); code, names = red(); open(f, 'w').write(s)
    got += bool(names); print('red' if names else 'FAIL', name + ':', len(names), names[:2], code, flush=True)
subprocess.run(['git', 'diff', '--exit-code', '--stat'], check=True)
print(f'taken out, part {part}: expected {len(mine)} red, got {got}, of {len(M)} in all')
sys.exit(got != len(mine))
