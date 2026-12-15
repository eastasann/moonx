provider "google" {
  project = var.project_id
  region  = "asia-southeast1"

  # The Billing Budgets API needs a quota project when called with user credentials.
  user_project_override = true
  billing_project       = var.project_id
}

locals {
  region = "asia-southeast1"
}

data "google_project" "this" {}

resource "google_artifact_registry_repository" "moonx" {
  repository_id          = "moonx"
  location               = local.region
  format                 = "DOCKER"
  cleanup_policy_dry_run = false

  # ADR-007: keep the latest 30 images and anything within 90 days, delete the rest.
  # A version that matches a KEEP policy is never deleted.
  cleanup_policies {
    id     = "keep-latest-30"
    action = "KEEP"

    most_recent_versions {
      keep_count = 30
    }
  }

  cleanup_policies {
    id     = "delete-older-than-90-days"
    action = "DELETE"

    condition {
      tag_state  = "ANY"
      older_than = "7776000s"
    }
  }
}

resource "google_storage_bucket" "backups" {
  name                        = "${var.project_id}-moonx-backups"
  location                    = local.region
  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false

  # ADR-028
  lifecycle_rule {
    condition {
      age = 30
    }

    action {
      type = "Delete"
    }
  }

  # SDD 7.2「個人情報」: deleted information leaves the backups within 30 days. Cloud
  # Storage's soft delete would keep a deleted dump 7 more days.
  soft_delete_policy {
    retention_duration_seconds = 0
  }
}

# make db-backup uploads with the JSON API, which needs create alone: each dump's name
# holds the time, so none replaces another, and without delete the account that writes
# them cannot remove or overwrite one (ADR-028). get and list are left out, so only the
# operators can read the backups (05_operation-runbook.md 6.2). The 30 days' deletion is
# Cloud Storage's own (the lifecycle rule above).
resource "google_project_iam_custom_role" "backup_writer" {
  role_id     = "moonxBackupWriter"
  title       = "moonx backup writer"
  permissions = ["storage.objects.create"]
}

resource "google_storage_bucket_iam_member" "backups_deploy" {
  bucket = google_storage_bucket.backups.name
  role   = google_project_iam_custom_role.backup_writer.id
  member = google_service_account.deploy.member
}

# deploy.yml's records of what each promotion migrated and deployed, which make promote
# reads (ADR-016). Unlike GitHub's workflow runs, they never expire: no lifecycle rule.
# They hold SHAs and times, no personal information, so Cloud Storage's soft delete keeps
# its default 7 days and can bring back a record deleted by hand.
resource "google_storage_bucket" "deploys" {
  name                        = "${var.project_id}-moonx-deploys"
  location                    = local.region
  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false
}

# make deploy-record creates each record with the JSON API, as make db-backup does, so the
# account that writes them can neither remove nor replace one. make promote reads them
# with the operator's own gcloud.
resource "google_project_iam_custom_role" "deploy_record_writer" {
  role_id     = "moonxDeployRecordWriter"
  title       = "moonx deploy record writer"
  permissions = ["storage.objects.create"]
}

resource "google_storage_bucket_iam_member" "deploys_deploy" {
  bucket = google_storage_bucket.deploys.name
  role   = google_project_iam_custom_role.deploy_record_writer.id
  member = google_service_account.deploy.member
}

# SDD 7.2「個人情報」: Cloud Run's request logs hold each URL with its query string
# (search words) and the invitation and password-reset tokens, so they are not stored.
# The exclusion goes on the _Default sink, the only sink that would store them. Here it
# covers both environments, which share the project, before either service exists
# (03_dev-setup.md 5.4 G applies envs/shared before I creates the services). The
# log-based metrics of both environments still count them (modules/environment), and
# production's 5xx alert reads those.
resource "google_logging_project_exclusion" "cloud_run_requests" {
  name        = "cloud-run-requests"
  description = "Cloud Run request logs keep URLs with search words and tokens (SDD 7.2, 11)."
  filter      = "LOG_ID(\"run.googleapis.com/requests\")"
}

# ADR-027
resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = "github"
}

resource "google_iam_workload_identity_pool_provider" "github_actions" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github-actions"

  attribute_mapping = {
    "google.subject"       = "assertion.sub"
    "attribute.repository" = "assertion.repository"
    "attribute.ref"        = "assertion.ref"
  }
  # 03_dev-setup.md 5.4 G checks this exact string.
  attribute_condition = "assertion.repository == '${var.github_repository}' && assertion.ref == 'refs/heads/main'"

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account" "deploy" {
  account_id   = "moonx-deploy"
  display_name = "moonx deploy (GitHub Actions)"
}

resource "google_service_account_iam_member" "deploy_workload_identity" {
  service_account_id = google_service_account.deploy.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository/${var.github_repository}"
}

# build.yml pushes the images; deploy.yml looks them up.
resource "google_artifact_registry_repository_iam_member" "deploy_writer" {
  location   = google_artifact_registry_repository.moonx.location
  repository = google_artifact_registry_repository.moonx.name
  role       = "roles/artifactregistry.writer"
  member     = google_service_account.deploy.member
}

# envs/production finds this channel by its display name and type: change them together.
resource "google_monitoring_notification_channel" "email" {
  display_name = "moonx alerts"
  type         = "email"

  labels = {
    email_address = var.alert_email
  }
}

resource "google_billing_budget" "monthly" {
  billing_account = var.billing_account_id
  display_name    = "moonx monthly"

  budget_filter {
    projects = ["projects/${data.google_project.this.number}"]
  }

  # The currency must be the billing account's: the Budget API rejects any other.
  amount {
    specified_amount {
      currency_code = "JPY"
      units         = "1500"
    }
  }

  # SDD 11章: mail at ¥750 and ¥1,500.
  threshold_rules {
    threshold_percent = 0.5
  }

  threshold_rules {
    threshold_percent = 1.0
  }

  all_updates_rule {
    monitoring_notification_channels = [google_monitoring_notification_channel.email.name]
  }
}
