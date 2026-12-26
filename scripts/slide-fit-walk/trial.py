# Temporary, in the runner only: the mend that is proposed, to see what it changes. The branch does not have it.
f = "apps/web/lib/slides/frame.ts"; s = open(f).read(); a = 'if(!ready){ready=true;tell("webdeck:ready")}'
assert s.count(a) == 1
open(f, "w").write(s.replace(a, 'if(!ready){ready=true;if(document.activeElement===f){f.blur();f.focus()}tell("webdeck:ready")}'))
