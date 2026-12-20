import re
n = 0
samples = []
for line in open("/home/hub/.config/ga-claude-decisions.log"):
    m = re.match(r"2026-12-21 (01:3[5-9]|02:0[0-9]|02:1[0-9]):", line)
    if m:
        n += 1
        if n <= 8:
            samples.append(line[:100])
print("decisions after 01:34:", n)
for s in samples:
    print(s.rstrip())
