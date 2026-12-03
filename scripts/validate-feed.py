# Validate a local RSS/Atom file with the W3C Feed Validator (https://github.com/w3c/feedvalidator), as if served at URL.
# Used by scripts/check-feeds.js; the validator's checkout is FEEDVALIDATOR (its root, with src/ inside).
# usage: python3 scripts/validate-feed.py <validator-root> <file> <public-url>
# Prints one line per problem; exits 1 when there is an error or warning at the online validator's "AA" level.
import os
import sys

root, path, url = sys.argv[1], sys.argv[2], sys.argv[3]
sys.path.insert(0, os.path.join(root, 'src'))
import feedvalidator  # noqa: E402
from feedvalidator import compatibility  # noqa: E402
from feedvalidator.formatter.text_plain import Formatter  # noqa: E402

with open(path, 'rb') as f:
    try:
        events = feedvalidator.validateStream(f, firstOccurrenceOnly=0, base=url)['loggedEvents']
    except feedvalidator.logging.ValidationFailure as vf:
        events = [vf.event]
problems = Formatter(compatibility.AA(events))
notices = Formatter([e for e in events if not type(e).__name__.startswith('Valid')])
for line in problems:
    print(line)
print('%d error/warning(s), %d notice(s)' % (len(problems), len(notices)))
sys.exit(1 if problems else 0)
