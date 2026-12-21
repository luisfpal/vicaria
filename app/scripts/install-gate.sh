#!/bin/sh
# Make every commit in this clone pass app/scripts/gate.sh (run once per clone).
hook="$(git rev-parse --git-dir)/hooks/pre-commit"
printf '#!/bin/sh\nexec sh "$(git rev-parse --show-toplevel)/app/scripts/gate.sh"\n' > "$hook" && chmod +x "$hook" && echo "installed $hook"
