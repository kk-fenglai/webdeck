# The one conflict with #143 and #144: the list of files that may call out for tests has a file of each.
import re
p = "apps/web/lint-rules.config.mjs"; s = open(p).read()
def both(m):
    ours, theirs = m.group(1), m.group(2)
    names = list(dict.fromkeys(re.findall(r'"([^"]+)"', ours.split("ignores")[1]) + re.findall(r'"([^"]+)"', theirs.split("ignores")[1])))
    return ours.split("\n")[0] + "\n  ignores: [" + ", ".join(f'"{n}"' for n in names) + "],\n"
s, n = re.subn(r"<<<<<<<[^\n]*\n(.*?)=======\n(.*?)>>>>>>>[^\n]*\n", both, s, flags=re.S)
assert n == 1; open(p, "w").write(s)
# With #143 also two neighbouring lines of the list of writers: its line of token-actions, ours of balance/actions.
p = "apps/web/lib/lost-update.test.ts"; s = open(p).read()
def writers(m):
    ours, theirs = m.group(1).splitlines(True), m.group(2).splitlines(True)
    assert len(ours) == len(theirs) == 2 and "token-actions" in theirs[0] and "addMoney" in ours[1]
    return theirs[0] + ours[1]
s, n = re.subn(r"<<<<<<<[^\n]*\n(.*?)=======\n(.*?)>>>>>>>[^\n]*\n", writers, s, flags=re.S)
assert n <= 1; open(p, "w").write(s)
