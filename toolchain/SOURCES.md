# Bundled AVR toolchain

Built by `scripts/make-toolchain.sh` from these packages (Ubuntu 24.04):

* avr-libc 1:2.0.0+Atmel3.7.0-1
* binutils-avr 2.26.20160125+Atmel3.7.0-2
* gcc-avr 1:7.3.0+Atmel3.7.0-1
* libc6 2.39-0ubuntu8.12
* libgmp10 2:6.3.0+dfsg-2ubuntu6.1
* libmpc3 1.3.1-1build1.1
* libmpfr6 4.2.1-1build1.1
* zlib1g 1:1.3.dfsg-3.1ubuntu2.3

GCC, binutils and glibc are GPL/LGPL software. Their complete source code is available from the
Ubuntu archive for exactly these versions: https://launchpad.net/ubuntu/+source/gcc-avr ,
https://launchpad.net/ubuntu/+source/binutils-avr , https://launchpad.net/ubuntu/+source/avr-libc ,
https://launchpad.net/ubuntu/+source/glibc (and gmp, mpclib3, mpfr4, zlib).
