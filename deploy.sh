#!/bin/sh
# Builds one image, updates the public service and the loading job, and checks the live service.
set -e
P="--project osxx-485115 --region us-east4 --quiet"; SA=object-graph-runtime@osxx-485115.iam.gserviceaccount.com; B=osxx-485115-object-graph
IMG=us-east4-docker.pkg.dev/osxx-485115/object-graph/napa-graph:$(date +%Y%m%d%H%M%S)
npm run check
gcloud builds submit . --project osxx-485115 --tag "$IMG" --gcs-source-staging-dir=gs://$B/builds/napa-graph --quiet >/dev/null
gcloud run services update napa-graph $P --image "$IMG"
gcloud run deploy napa-guard $P --image "$IMG" --service-account $SA --no-allow-unauthenticated --command node --args guard.mjs --concurrency 40 --max-instances 10 --cpu 1 --memory 512Mi
if [ -f ../keys/owner.key ]; then gcloud run deploy napa-agents $P --image "$IMG" --service-account $SA --allow-unauthenticated --command node --args agents/server.mjs --set-env-vars "OWNER_HASH=$(shasum -a 256 < ../keys/owner.key | cut -d' ' -f1),BUCKET=$B" --max-instances 3 --cpu 1 --memory 512Mi; fi
gcloud run jobs deploy napa-load $P --image "$IMG" --service-account $SA --cpu 2 --memory 4Gi --max-retries 1 --task-timeout 1h --add-volume name=sheets,type=cloud-storage,bucket=$B --add-volume-mount volume=sheets,mount-path=/data --command node --args load.mjs
BASE=https://napa.miscsubjects.com npm run check
