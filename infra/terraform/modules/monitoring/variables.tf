variable "project_id" {
  description = "Google Cloud project ID ({GCP_PROJECT_ID}), which the uptime check reports under."
  type        = string
}

variable "service_name" {
  description = "Cloud Run service the alerts watch (moonx-api-production)."
  type        = string
}

variable "requests_metric" {
  description = "Log-based metric of the service's requests, the error rate's denominator, made by modules/environment."
  type        = string
}

variable "server_errors_metric" {
  description = "Log-based metric of the service's 5xx, made by modules/environment."
  type        = string
}

variable "host" {
  description = "Public host the uptime check opens ({DOMAIN})."
  type        = string
}

variable "notification_channel" {
  description = "Full name of the mail channel the alerts go to (projects/<project>/notificationChannels/<id>), created by envs/shared."
  type        = string
}

variable "uptime_check_enabled" {
  description = "Creates the uptime check and its alert. False until the domain's certificate exists (03_dev-setup.md 5.4 I-6, J)."
  type        = bool
}
