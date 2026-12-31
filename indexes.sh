#!/bin/sh
# Database indexes. Every field is unindexed except the ones listed here. Safe to run again.
P="--project=${PROJECT:-osxx-485115} --database=${DATABASE:-object-graph} --async --quiet"
f() { gcloud firestore indexes fields update "$2" --collection-group="$1" $P $3; }
for c in nodes held_nodes; do
  f $c '*' --disable-indexes
  for a in nw np tw names; do f $c $a --index=array-config=contains; done
  for s in kind type batch agency state; do f $c $s --index=order=ascending; done
  f $c at '--index=order=ascending --index=order=descending'
  gcloud firestore indexes composite create --collection-group=$c --field-config=field-path=kind,order=ascending --field-config=field-path=geohash,order=ascending $P
done
f rows '*' --disable-indexes
f rows tw --index=array-config=contains
for c in edges held_edges; do
  f $c '*' --disable-indexes
  for s in from to relation batch at; do f $c $s --index=order=ascending; done
done
