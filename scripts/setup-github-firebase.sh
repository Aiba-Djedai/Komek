#!/usr/bin/env bash
# Run once in Google Cloud Shell while signed in as a project administrator.
set -euo pipefail

project_id='komek-70ddd'
project_number='953731008531'
pool_id='komek-github'
provider_id='github'
service_account_id='github-firebase-deploy'
service_account="${service_account_id}@${project_id}.iam.gserviceaccount.com"
repository_id='1426043168'
repository_owner_id='98657417'
branch_ref='refs/heads/feat/firebase-migration'

command -v gcloud >/dev/null
actual_number="$(gcloud projects describe "$project_id" --format='value(projectNumber)')"
if [[ "$actual_number" != "$project_number" ]]; then
  echo 'The Firebase project number does not match the deployment configuration.' >&2
  exit 1
fi

gcloud services enable \
  iam.googleapis.com \
  iamcredentials.googleapis.com \
  sts.googleapis.com \
  cloudresourcemanager.googleapis.com \
  firebase.googleapis.com \
  firebasehosting.googleapis.com \
  firebaserules.googleapis.com \
  firestore.googleapis.com \
  --project="$project_id" --quiet

if ! gcloud iam service-accounts describe "$service_account" \
  --project="$project_id" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$service_account_id" \
    --display-name='Komek GitHub deployment' --project="$project_id" --quiet
fi

for role in \
  roles/firebasehosting.admin \
  roles/firebaserules.admin \
  roles/datastore.indexAdmin \
  roles/firebase.viewer \
  roles/serviceusage.serviceUsageConsumer; do
  gcloud projects add-iam-policy-binding "$project_id" \
    --member="serviceAccount:${service_account}" --role="$role" \
    --condition=None --quiet >/dev/null
done

if ! gcloud iam workload-identity-pools describe "$pool_id" \
  --location=global --project="$project_id" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools create "$pool_id" \
    --location=global --display-name='Komek GitHub Actions' \
    --project="$project_id" --quiet
fi

attribute_mapping='google.subject=assertion.sub,attribute.repository_id=assertion.repository_id'
attribute_condition="assertion.repository_id == '${repository_id}' && assertion.repository_owner_id == '${repository_owner_id}' && assertion.ref == '${branch_ref}'"
if gcloud iam workload-identity-pools providers describe "$provider_id" \
  --workload-identity-pool="$pool_id" --location=global \
  --project="$project_id" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools providers update-oidc "$provider_id" \
    --workload-identity-pool="$pool_id" --location=global \
    --issuer-uri='https://token.actions.githubusercontent.com' \
    --attribute-mapping="$attribute_mapping" \
    --attribute-condition="$attribute_condition" --project="$project_id" --quiet
else
  gcloud iam workload-identity-pools providers create-oidc "$provider_id" \
    --workload-identity-pool="$pool_id" --location=global \
    --issuer-uri='https://token.actions.githubusercontent.com' \
    --attribute-mapping="$attribute_mapping" \
    --attribute-condition="$attribute_condition" --project="$project_id" --quiet
fi

gcloud iam service-accounts add-iam-policy-binding "$service_account" \
  --role='roles/iam.workloadIdentityUser' \
  --member="principalSet://iam.googleapis.com/projects/${project_number}/locations/global/workloadIdentityPools/${pool_id}/attribute.repository_id/${repository_id}" \
  --condition=None --project="$project_id" --quiet >/dev/null

echo 'Google Cloud access configured for Aiba-Djedai/Komek, branch feat/firebase-migration.'
echo 'Wait a few minutes for permissions to propagate, then re-run the GitHub Actions deployment.'
