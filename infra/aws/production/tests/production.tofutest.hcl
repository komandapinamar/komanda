mock_provider "aws" {
  mock_resource "aws_sns_topic" {
    defaults = { arn = "arn:aws:sns:us-east-1:123456789012:komanda-production-whatsapp-events" }
  }
  mock_data "aws_availability_zones" {
    defaults = { names = ["us-east-1a", "us-east-1b"] }
  }
}
run "single_az_production" {
  command = plan
  variables {
    app_ami_id = "ami-0123456789abcdef0"
  }
  assert {
    condition = (
      aws_db_instance.core.multi_az == false &&
      aws_db_instance.core.publicly_accessible == false &&
      aws_db_instance.core.availability_zone == aws_subnet.app.availability_zone
    )
    error_message = "Production requires private Single-AZ PostgreSQL alongside application compute."
  }
}
