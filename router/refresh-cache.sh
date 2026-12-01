#!/bin/sh

if [ -z "$IPKG_INSTROOT" ]; then
    rm -f /tmp/luci-indexcache.*
    rm -rf /tmp/luci-modulecache/
fi

exit 0
