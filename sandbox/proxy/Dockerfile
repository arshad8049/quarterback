# Quarterback egress proxy Ⓟ (agent-sandbox.md §4.2): ubuntu/squid (validated
# in E3) plus the Unix-socket bridge. The policy is rendered per run and passed
# in as QB_SQUID_CONF; the entrypoint writes it before starting Squid.
#
# Base pin (KAN-44 ruling 11072): the manifest-list digest registry-1.docker.io served on 2026-12-13 for both
# ubuntu/squid:latest and ubuntu/squid:6.6-24.04_beta (Canonical, Ubuntu 24.04 LTS base; image created
# 2025-11-24T13:31:32Z). Multi-arch index; linux/amd64 sha256:8fafd41d6ddceb295d26eea9938321d825ac5351c7e46cf6a8aa5d093b8ed1ce,
# linux/arm64/v8 sha256:eecf35336788c1ab143566bca99ac58f213e9f17906a9a684346d7b323b6696c. `latest` has served this digest
# since 2025-11-24, so it is most likely the base the 2026-12-11 gate 1 attempt built from (not proven: that build's
# base digest was not recorded). Its image config declares VOLUME /var/log/squid /var/spool/squid, which every
# proxy container inherits.
# To update: read the new Docker-Content-Digest from the registry for the chosen tag, record the date, platform
# digests and reason here, and treat it as a new candidate (it changes the proxy image).
FROM ubuntu/squid:6.6-24.04_beta@sha256:6a097f68bae708cedbabd6188d68c7e2e7a38cedd05a176e1cc0ba29e3bbe029
RUN apt-get update \
 && apt-get install -y --no-install-recommends socat \
 && rm -rf /var/lib/apt/lists/*
COPY entry.sh /entry.sh
RUN chmod 0755 /entry.sh
ENTRYPOINT ["/entry.sh"]
