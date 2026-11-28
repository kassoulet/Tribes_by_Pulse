#!/bin/sh
for p in $(ps -eo pid,args | awk "/node (--prof )?run[.]mjs/ {print \$1}"); do kill $p; done
