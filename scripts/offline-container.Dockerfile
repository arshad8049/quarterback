# scripts/offline-container.Dockerfile — the image for `npm run test:offline -- --container` (KAN-44 10922, option b).
#
# Built by scripts/test-offline.sh from a tracked-only snapshot of the repository sent as the build context on stdin
# (KAN-44 10931): `git ls-files` index paths only, nothing outside the index, minus a reviewed credential /
# local-state denylist (env files, credentials files, keys, package-manager auth, local-state directories; the list
# is in build_image of scripts/test-offline.sh); the runner refuses (exit 3) if the snapshot cannot be enumerated. The denylist is defense in depth: it does not prove
# that tracked source holds no secret. This build is networked (npm ci fetches the lockfile-pinned packages) and is the
# only networked phase. The unit suite then runs from this image with `docker run --network none --cap-drop ALL
# --security-opt no-new-privileges --user node`, with no mount of the home, the repository or a Docker socket.
#
# Nothing secret goes in: no host credential, no build secret, no token build arg, no .npmrc, no Docker config.
# The canary below is a DUMMY.
ARG NODE_IMAGE=node:22-bookworm
FROM ${NODE_IMAGE}

# Dummy canary credential, owned by root with mode 0600: the runtime user (node, no capabilities) must get EACCES.
RUN mkdir -p /qb-canary \
 && echo 'dummy canary credential for the offline probe; not a secret' > /qb-canary/credentials.json \
 && chown -R root:root /qb-canary && chmod 0700 /qb-canary && chmod 0600 /qb-canary/credentials.json

RUN mkdir -p /qb/repo && chown node:node /qb/repo
WORKDIR /qb/repo
COPY --chown=node:node . /qb/repo
USER node
# A local git repository over the copy (tests such as qb36 list the sources with `git ls-files`). It holds only the
# copied files, one synthetic commit, no remote and no history from the host.
RUN git init -q \
 && git add -A \
 && git -c user.name=qb-offline -c user.email=qb-offline@example.invalid commit -q --no-gpg-sign -m "offline copy"
RUN npm ci --no-audit --no-fund \
 && for d in intent agent context verify memory bench; do (cd "$d" && npm ci --no-audit --no-fund) || exit 1; done \
 && mkdir -p /tmp/qb-offline/home /tmp/qb-offline/tmp
