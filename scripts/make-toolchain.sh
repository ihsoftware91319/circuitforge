#!/usr/bin/env bash
# Build a self-contained AVR toolchain in ./toolchain from the installed Debian/Ubuntu packages
# (gcc-avr, binutils-avr, avr-libc). Every program is started through a bundled glibc loader,
# so the bundle runs on Linux x86-64 hosts with an older glibc too (e.g. Vercel's Amazon Linux 2023).
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=toolchain
GCCV=$(avr-gcc -dumpversion)
rm -rf "$OUT"; mkdir -p "$OUT"/{bin,.elf/bin,.glibc}

# --- files, mirroring the /usr layout so gcc's relative search paths keep working
copy() { mkdir -p "$OUT/$(dirname "$2")"; cp -a "$1" "$OUT/$2"; }
copy /usr/lib/gcc/avr/$GCCV               lib/gcc/avr/$GCCV
copy /usr/lib/avr/include                  lib/avr/include
mkdir -p "$OUT/lib/avr/lib"
cp -a /usr/lib/avr/lib/ldscripts "$OUT/lib/avr/lib/"
cp -a /usr/lib/avr/lib/avr5 "$OUT/lib/avr/lib/"            # ATmega328P = avr5
# only avr5 multilib + the 328p device spec are needed; drop the rest to keep the bundle small
find "$OUT/lib/gcc/avr/$GCCV" -mindepth 1 -maxdepth 1 -type d \( -name 'avr*' -a ! -name avr5 \) -exec rm -rf {} +
find "$OUT/lib/gcc/avr/$GCCV/device-specs" -type f ! -name 'specs-atmega328p' -delete
rm -rf "$OUT/lib/gcc/avr/$GCCV"/{lto1,install-tools,plugin,tiny-stack,libgcc.a,libgcov.a}
# register definitions: keep the ATmega328P file, drop the hundreds of other device headers
find "$OUT/lib/avr/include/avr" -maxdepth 1 -name 'io*.h' ! -name 'io.h' ! -name 'iom328p.h' -delete
find "$OUT/lib/avr/lib/avr5" -name 'crt*.o' ! -name 'crtatmega328p.o' -delete

# --- shared libraries the programs need, including glibc itself
for lib in ld-linux-x86-64.so.2 libc.so.6 libm.so.6 libz.so.1 libgmp.so.10 libmpc.so.3 libmpfr.so.6; do
  cp -L "$(ldconfig -p | awk -v l="$lib" '$1==l && /x86-64/ {print $NF; exit}')" "$OUT/.glibc/$lib"
done

# --- wrap every ELF program: the real binary moves to .elf/, a tiny sh script takes its place
wrap() {   # $1 = path inside $OUT
  local rel="$1" depth up
  mkdir -p "$OUT/.elf/$(dirname "$rel")"
  mv "$OUT/$rel" "$OUT/.elf/$rel"
  depth=$(awk -F/ '{print NF-1}' <<<"$rel"); up=$(printf '../%.0s' $(seq 1 "$depth"))
  cat > "$OUT/$rel" <<SH
#!/bin/sh
d=\${0%/*}; R=\$(cd "\$d/${up%/}" && pwd)
exec "\$R/.glibc/ld-linux-x86-64.so.2" --library-path "\$R/.glibc" --argv0 "\$0" "\$R/.elf/$rel" "\$@"
SH
  chmod +x "$OUT/$rel"
}
for t in gcc g++ objcopy size; do cp -L /usr/bin/avr-$t "$OUT/bin/avr-$t"; wrap bin/avr-$t; done
mkdir -p "$OUT/lib/avr/bin"
# binutils locate their linker scripts relative to lib/avr/bin, so the real as/ld/ar live there
for t in as ld ar; do
  cp -L /usr/bin/avr-$t "$OUT/lib/avr/bin/$t"; wrap lib/avr/bin/$t
  printf '#!/bin/sh\nexec "${0%%/*}/../lib/avr/bin/%s" "$@"\n' "$t" > "$OUT/bin/avr-$t"; chmod +x "$OUT/bin/avr-$t"
done
for t in cc1 cc1plus collect2 lto-wrapper; do [ -f "$OUT/lib/gcc/avr/$GCCV/$t" ] && wrap lib/gcc/avr/$GCCV/$t; done

cat > "$OUT/SOURCES.md" <<MD
# Bundled AVR toolchain

Built by \`scripts/make-toolchain.sh\` from these packages (Ubuntu $(. /etc/os-release; echo "$VERSION_ID")):

$(dpkg-query -W -f='* ${Package} ${Version}\n' gcc-avr binutils-avr avr-libc libc6 libgmp10 libmpc3 libmpfr6 zlib1g 2>/dev/null)

GCC, binutils and glibc are GPL/LGPL software. Their complete source code is available from the
Ubuntu archive for exactly these versions: https://launchpad.net/ubuntu/+source/gcc-avr ,
https://launchpad.net/ubuntu/+source/binutils-avr , https://launchpad.net/ubuntu/+source/avr-libc ,
https://launchpad.net/ubuntu/+source/glibc (and gmp, mpclib3, mpfr4, zlib).
MD
du -sh "$OUT"; echo "toolchain ready: $OUT/bin/avr-gcc"
