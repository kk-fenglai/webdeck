# The conflicts #103 and #146 already have with main: neighbouring lines of three lists. None of them is in a file this branch changes on purpose.
import re
def join(path, how):
    s = open(path).read()
    s, n = re.subn(r"<<<<<<<[^\n]*\n(.*?)=======\n(.*?)>>>>>>>[^\n]*\n", lambda m: how(m.group(1), m.group(2)), s, flags=re.S)
    assert n <= 1, path; open(path, "w").write(s)
names = lambda s: re.findall(r'"([^"]+)"', s)
join("apps/web/lint-rules.config.mjs", lambda a, b: a.split("\n")[0] + "\n  ignores: [" + ", ".join(f'"{n}"' for n in dict.fromkeys(names(a.split("ignores")[1]) + names(b.split("ignores")[1]))) + "],\n")
def writers(a, b):
    a, b = a.splitlines(True), b.splitlines(True)
    assert len(a) == len(b) == 2 and "disconnectApp" in a[0] and "addMoney" in b[1]
    return a[0] + b[1]
join("apps/web/lib/lost-update.test.ts", writers)
join("apps/web/lib/errors.ts", lambda a, b: "  | " + " | ".join(f'"{n}"' for n in dict.fromkeys(names(a) + names(b))) + "\n")
