# The one conflict with #143 and #144: the list of files that may call out for tests has a file of each.
import re
p = "apps/web/lint-rules.config.mjs"; s = open(p).read()
def both(m):
    ours, theirs = m.group(1), m.group(2)
    names = list(dict.fromkeys(re.findall(r'"([^"]+)"', ours.split("ignores")[1]) + re.findall(r'"([^"]+)"', theirs.split("ignores")[1])))
    return ours.split("\n")[0] + "\n  ignores: [" + ", ".join(f'"{n}"' for n in names) + "],\n"
s, n = re.subn(r"<<<<<<<[^\n]*\n(.*?)=======\n(.*?)>>>>>>>[^\n]*\n", both, s, flags=re.S)
assert n == 1; open(p, "w").write(s)
