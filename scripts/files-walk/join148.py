# The one conflict with #148: neighbouring lines of the list of what writes.
p = "apps/web/lib/lost-update.test.ts"; s = open(p).read()
a, m, b = s.index("<<<<<<<"), s.index("=======\n"), s.index(">>>>>>>")
theirs = s[m + 8:b]
old = 'switchAccount: { safe: "signs out" } },\n'
assert theirs.count(old) == 1 and "switchAccountForFiles" in s[a:m]
theirs = theirs.replace(old, 'switchAccount: { safe: "signs out" }, switchAccountForFiles: { safe: "signs out" } },\n  "app/api/connect/files/route.ts": { POST: { safe: own } },\n')
s = s[:a] + theirs + s[s.index("\n", b) + 1:]
assert "<<<<<<<" not in s and ">>>>>>>" not in s
open(p, "w").write(s)
