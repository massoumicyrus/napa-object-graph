#!/bin/sh
# Puts the lock on the graph. Safe to run again.
# 1 The service account can add and change records, never delete one. 2 Google calls napa-guard (guard.mjs) for every change, deletion and hidden record, whoever made it; what was lost is put back.
# 3 A full copy every day in a bucket from which nothing can be deleted for 90 days, not even by the owner of the project (the retention is locked, see README).
P="--project osxx-485115 --quiet"; R=us-east4; SA=object-graph-runtime@osxx-485115.iam.gserviceaccount.com; EV=object-graph-events@osxx-485115.iam.gserviceaccount.com; ROLE=projects/osxx-485115/roles/objectGraphWriter; COPIES=osxx-485115-napa-graph-copies
CAN=datastore.databases.export,datastore.databases.get,datastore.databases.getMetadata,datastore.databases.list,datastore.entities.allocateIds,datastore.entities.create,datastore.entities.get,datastore.entities.list,datastore.entities.update,datastore.namespaces.get,datastore.namespaces.list,datastore.statistics.get,datastore.statistics.list,resourcemanager.projects.get
gcloud iam roles create objectGraphWriter $P --title "Object graph: write, never delete" --permissions $CAN 2>/dev/null || gcloud iam roles update objectGraphWriter $P --permissions $CAN
gcloud projects add-iam-policy-binding osxx-485115 --quiet --condition=None --member serviceAccount:$SA --role $ROLE >/dev/null
gcloud projects remove-iam-policy-binding osxx-485115 --quiet --condition=None --member serviceAccount:$SA --role roles/datastore.user >/dev/null 2>&1
gcloud run services add-iam-policy-binding napa-guard $P --region $R --member serviceAccount:$EV --role roles/run.invoker >/dev/null
on() { gcloud eventarc triggers create "$1" $P --location $R --destination-run-service napa-guard --destination-run-region $R --event-filters type=google.cloud.firestore.document.v1.$2.withAuthContext --event-filters database=object-graph --event-filters-path-pattern "document=$3" --event-data-content-type application/protobuf --service-account $EV; }
on napa-guard-updated updated '{collection}/{id}'
on napa-guard-deleted deleted '{collection}/{id}'
on napa-guard-hidden-record created 'held_nodes/{id}'
on napa-guard-hidden-link created 'held_edges/{id}'
gcloud services enable cloudscheduler.googleapis.com $P
for r in objectCreator legacyBucketReader; do gcloud storage buckets add-iam-policy-binding gs://$COPIES $P --member serviceAccount:$SA --role roles/storage.$r >/dev/null; done
gcloud scheduler jobs create http napa-graph-daily-copy $P --location $R --schedule "20 11 * * *" --uri https://firestore.googleapis.com/v1/projects/osxx-485115/databases/object-graph:exportDocuments --http-method POST --headers content-type=application/json --message-body "{\"outputUriPrefix\":\"gs://$COPIES\"}" --oauth-service-account-email $SA
