# syntax=docker/dockerfile:1.7
FROM postgis/postgis:16-3.7@sha256:562252d39a72cb723c8f0394e14f8700bdb7a37d5775d1d4da19d86b8b984885 AS postgis
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y --with-new-pkgs --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*

FROM postgis AS libxml2-build
WORKDIR /build
# Canonical's CVE-2026-6653 backport for libxml2 2.9.14. Build the Debian
# package from its original source to keep the runtime's libxml2.so.2 ABI.
ADD --checksum=sha256:d2d821830eb60edbcfcbe30e2827420e9e439e98c85c812352969cdda764d60b \
    https://snapshot.ubuntu.com/ubuntu/20261210T000000Z/pool/main/libx/libxml2/libxml2_2.9.14+dfsg-1.3ubuntu3.10.debian.tar.xz \
    /build/canonical-patches.tar.xz
RUN set -eu; \
    export DEBIAN_FRONTEND=noninteractive DEB_BUILD_PROFILES=nopython DEB_BUILD_OPTIONS='nocheck parallel=2'; \
    printf '%s\n' 'deb-src http://deb.debian.org/debian trixie main' \
        'deb-src http://deb.debian.org/debian trixie-updates main' \
        'deb-src http://deb.debian.org/debian-security trixie-security main' \
        > /etc/apt/sources.list.d/kours-src.list; \
    apt-get update; \
    apt-get install -y --no-install-recommends build-essential dpkg-dev; \
    version="$(dpkg-query -W -f='${Version}' libxml2)"; \
    apt-get build-dep -y --arch-only --no-install-recommends "libxml2=$version"; \
    apt-get source "libxml2=$version"; \
    cd libxml2-*/; \
    tar -xOf /build/canonical-patches.tar.xz debian/patches/CVE-2026-6653.patch > /build/canonical.patch; \
    sed '/^Index: .*\/testrecurse\.c$/,$d' /build/canonical.patch > debian/patches/kours-CVE-2026-6653.patch; \
    printf '%s\n' kours-CVE-2026-6653.patch >> debian/patches/series; \
    { printf 'libxml2 (%s+kours1) trixie; urgency=high\n\n  * Backport the fix for CVE-2026-6653.\n\n -- Kours <security@kours.invalid>  Thu, 10 Dec 2026 00:00:00 +0000\n\n' "$version"; \
        cat debian/changelog; } > /build/changelog; \
    mv /build/changelog debian/changelog; \
    dpkg-buildpackage -B -us -uc; \
    mkdir /out; \
    mv "../libxml2_${version}+kours1_$(dpkg --print-architecture).deb" /out/libxml2.deb

FROM postgis
RUN --mount=type=bind,from=libxml2-build,source=/out,target=/packages \
    dpkg -i /packages/libxml2.deb && apt-get check

# Use Debian's patched privilege drop utility in the PostgreSQL entry points.
RUN set -eux; \
    for file in /usr/local/bin/docker-entrypoint.sh /usr/local/bin/docker-ensure-initdb.sh /usr/local/bin/docker-enforce-initdb.sh; do \
        sed -i 's/exec gosu postgres/exec setpriv --reuid=postgres --regid=postgres --init-groups --/' "$file"; \
    done; \
    ! grep -q 'exec gosu ' /usr/local/bin/docker-*.sh; \
    test "$(setpriv --reuid=postgres --regid=postgres --init-groups -- id -un)" = postgres; \
    rm -f /usr/local/bin/gosu
