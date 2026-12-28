# The one conflict with #144: this branch's calls, that one's sentence for no answer.
import re
p = "apps/web/components/home/composer.tsx"
s = open(p).read()
s, n = re.subn(r"<<<<<<<[^\n]*\n(.*?\n)    \} catch \{\n.*?=======\n.*?(    \} catch \(e\) \{\n.*?)>>>>>>>[^\n]*\n", r"\1\2", s, flags=re.S)
assert n == 1 and "aiWrites" in s and "noAnswer(e" in s and "<<<<" not in s
open(p, "w").write(s)
