#!/bin/sh
# Puts the door to #napa and the owner's page of the models online, from what is committed: agents/release.sh napa-slack | napa-agents
# The new version first answers under an address of its own; visitors get it when it does.
set -e
cd "$(dirname "$0")/.."; S=$1; D=$(mktemp -d); IMG=us-east4-docker.pkg.dev/osxx-485115/object-graph/$S:$(date +%Y%m%d%H%M%S); P="--project osxx-485115 --region us-east4 --quiet"; SA=object-graph-runtime@osxx-485115.iam.gserviceaccount.com
git archive HEAD | tar -x -C "$D"; [ "$S" = napa-slack ] && cp "$D/slack-door/Dockerfile" "$D/Dockerfile"
gcloud builds submit "$D" --project osxx-485115 --tag "$IMG" --gcs-source-staging-dir=gs://osxx-485115-object-graph/builds/$S --quiet >/dev/null
case $S in
  napa-slack) gcloud run deploy $S $P --image "$IMG" --service-account $SA --memory 512Mi --max-instances 4 --update-secrets SITE_KEY=napa-site-key:latest --update-env-vars CHANNEL=napa,TEAM=T0D1DB8U99A --no-traffic --tag next;;
  napa-agents) gcloud run deploy $S $P --image "$IMG" --service-account $SA --max-instances 3 --memory 1Gi --timeout 3600 --update-secrets MODEL_KEYS=napa-agents-keys:latest --update-env-vars SHEET=1M2ZT4_axv2x0X_0hAewN7eOWgUE1dA_Vz5lfjN45Np8,SELF=https://napa-agents-778859562557.us-east4.run.app,FILES=https://napa-agents-778859562557.us-east4.run.app/file --no-traffic --tag next;;
esac
curl -fsS "https://next---$S-c4sp4phhwq-uk.a.run.app/health"
gcloud run services update-traffic $S $P --to-latest
curl -fsS "https://$S-778859562557.us-east4.run.app/health"; echo " $S is online"
