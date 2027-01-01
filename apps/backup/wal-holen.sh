#!/bin/sh
# Holt ein Stück der laufenden Änderungen aus der Sicherung: wal-holen.sh <Ordner> <Name> <Ziel>
# Fertige Stücke sind nach einer Weile gepackt, das jüngste wird noch geschrieben und endet auf .partial.
if [ -f "$1/$2" ]; then exec cp "$1/$2" "$3"; fi
if [ -f "$1/$2.gz" ]; then gzip -dc "$1/$2.gz" > "$3.neu" && exec mv "$3.neu" "$3"; exit 1; fi
if [ -f "$1/$2.partial" ]; then exec cp "$1/$2.partial" "$3"; fi
exit 1
