# AWS: ECS, RDS and S3

> Related: [Running in the Cloud](cloud.md) (read it first: modes, limits, checks) · [Configuration](configuration.md) · [Updates & Backups](updates.md)

[ECS Express Mode](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/express-service-overview.html) runs the
container on Fargate and sets up the load balancer, the HTTPS address and the log. It costs nothing extra; you pay for
Fargate, the load balancer and the public IP addresses. (App Runner is closed to new customers.)

You need the `aws` CLI (version 2, a recent one), signed in as an administrator, a default VPC in the region, and
`openssl`. Set these once per shell:

```bash
export AWS_REGION=eu-west-1
VERSION=<version>                                  # a release, e.g. the latest on GitHub
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
BUCKET=localess-files-$ACCOUNT
VPC=$(aws ec2 describe-vpcs --filters Name=is-default,Values=true --query 'Vpcs[0].VpcId' --output text)
```

## 1. Set up once

**The bucket**, with incomplete uploads deleted after a day:

```bash
aws s3api create-bucket --bucket $BUCKET --create-bucket-configuration LocationConstraint=$AWS_REGION   # us-east-1: without the configuration
aws s3api put-bucket-lifecycle-configuration --bucket $BUCKET --lifecycle-configuration \
  '{"Rules":[{"ID":"incomplete-uploads","Status":"Enabled","Filter":{},"AbortIncompleteMultipartUpload":{"DaysAfterInitiation":1}}]}'
```

**The network.** Containers get the group `localess-app`, and only that group reaches the database:

```bash
APP_SG=$(aws ec2 create-security-group --group-name localess-app --description "Localess" --vpc-id $VPC --query GroupId --output text)
DB_SG=$(aws ec2 create-security-group --group-name localess-db --description "Localess database" --vpc-id $VPC --query GroupId --output text)
aws ec2 authorize-security-group-ingress --group-id $DB_SG --protocol tcp --port 5432 --source-group $APP_SG
```

**The database:**

```bash
DB_PASSWORD=$(openssl rand -hex 24)
aws rds create-db-instance --db-instance-identifier localess-db --engine postgres --engine-version 18 \
  --db-instance-class db.t4g.small --storage-type gp3 --allocated-storage 20 --storage-encrypted \
  --db-name localess --master-username localess --master-user-password $DB_PASSWORD \
  --vpc-security-group-ids $DB_SG --no-publicly-accessible --backup-retention-period 7
aws rds wait db-instance-available --db-instance-identifier localess-db
DB_HOST=$(aws rds describe-db-instances --db-instance-identifier localess-db --query 'DBInstances[0].Endpoint.Address' --output text)
```

**The secrets.** RDS accepts encrypted connections only, with a certificate of Amazon's own authority, which the image
does not have. `no-verify` encrypts without checking it, inside your VPC; to check it, see
[Checking the certificate](#checking-the-database-certificate).

```bash
DB_SECRET=$(aws secretsmanager create-secret --name localess-database-url --query ARN --output text \
  --secret-string "postgres://localess:$DB_PASSWORD@$DB_HOST:5432/localess?sslmode=no-verify")
KEY_SECRET=$(aws secretsmanager create-secret --name localess-secret-key --query ARN --output text \
  --secret-string "$(openssl rand -hex 32)")
aws secretsmanager get-secret-value --secret-id localess-secret-key --query SecretString --output text   # keep a copy outside AWS
```

**The roles.** One starts the container and reads the secrets, one lets ECS manage the load balancer, and one is
Localess' own, for the bucket (no access key is needed):

```bash
trust() { printf '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"%s"},"Action":"sts:AssumeRole"}]}' $1; }
aws iam create-role --role-name localess-execution --assume-role-policy-document "$(trust ecs-tasks.amazonaws.com)"
aws iam create-role --role-name localess-infrastructure --assume-role-policy-document "$(trust ecs.amazonaws.com)"
aws iam create-role --role-name localess-task --assume-role-policy-document "$(trust ecs-tasks.amazonaws.com)"

aws iam attach-role-policy --role-name localess-execution \
  --policy-arn arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy
aws iam attach-role-policy --role-name localess-infrastructure \
  --policy-arn arn:aws:iam::aws:policy/service-role/AmazonECSInfrastructureRoleforExpressGatewayServices
aws iam put-role-policy --role-name localess-execution --policy-name secrets --policy-document \
  "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":\"secretsmanager:GetSecretValue\",\"Resource\":[\"$DB_SECRET\",\"$KEY_SECRET\"]}]}"
```

Give `localess-task` the bucket policy of [Configuration → AWS S3](configuration.md#aws-s3), with your bucket's name,
saved as `s3-policy.json`:

```bash
aws iam put-role-policy --role-name localess-task --policy-name files --policy-document file://s3-policy.json
```

## 2. Deploy (always running)

```bash
cat > container.json <<EOF
{
  "image": "ghcr.io/localess/localess:$VERSION",
  "containerPort": 3000,
  "environment": [
    { "name": "LOCALESS_STORAGE_URL", "value": "s3://$BUCKET?region=$AWS_REGION" },
    { "name": "LOCALESS_PUBLIC_URL", "value": "https://localess.ecs.$AWS_REGION.on.aws" }
  ],
  "secrets": [
    { "name": "DATABASE_URL", "valueFrom": "$DB_SECRET" },
    { "name": "LOCALESS_SECRET_KEY", "valueFrom": "$KEY_SECRET" }
  ]
}
EOF
aws ecs create-express-gateway-service --service-name localess \
  --primary-container file://container.json --health-check-path /api/health \
  --cpu 1024 --memory 2048 --cpu-architecture ARM64 \
  --scaling-target '{"minTaskCount":1,"maxTaskCount":1}' \
  --network-configuration "{\"securityGroups\":[\"$APP_SG\"]}" \
  --execution-role-arn arn:aws:iam::$ACCOUNT:role/localess-execution \
  --infrastructure-role-arn arn:aws:iam::$ACCOUNT:role/localess-infrastructure \
  --task-role-arn arn:aws:iam::$ACCOUNT:role/localess-task \
  --monitor-resources
```

- If it can't assume a role, wait a minute and repeat: new roles take a moment.
- `ARM64` is cheaper than `X86_64`; the image has both.
- The command prints the service's address. When it isn't the one in `LOCALESS_PUBLIC_URL`, correct `container.json` and
  [update the service](#operating).
- The load balancer closes a connection idle for 60 seconds. Localess sends a live-update signal every 25, so nothing has
  to be set.

Then [check the installation](cloud.md#check-the-installation). The first administrator's password is in the service's
CloudWatch log group, whose name starts with `/aws/ecs/default/localess`.

## On request

**Localess can't do this on AWS today.** Fargate does not start a container when a request arrives. The two kinds of
Lambda function do, but neither fits:

| | Why not |
|---|---|
| Lambda functions | Requests of 6 MB at most, and the process is frozen between requests, which stops background work and live updates |
| [Lambda Web Functions](https://docs.aws.amazon.com/lambda/latest/dg/web-functions.html) (since October 2026) | They run a normal Node.js server and stream both ways, so they come close. But see below |

What stands in the way with Web Functions
([quotas](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html#web-functions-quotas)):

- **No container images.** They take a .zip of up to 512 MB unpacked, for ARM. Localess is released as an image only, and
  needs ffmpeg and Perl, which would have to go into that .zip.
- **Fixed size:** 2 vCPU, 2 GB of memory and 512 MB of temp folder. A larger video gets no size, duration or thumbnail.
- **15 minutes per request** at most (30 seconds unless set), for uploads and downloads too.
- **They may be removed at any time**, with one second to finish. A running import from Firebase would be cut off.
- **Several at once.** The number can't be limited to one, and each opens its own database connections.
- **Your own domain** needs CloudFront in front.

For an installation that pauses when nobody uses it, take [Google Cloud](google-cloud.md) or
[Cloudflare](cloudflare.md); the files can stay in S3. Or stop it on a schedule:

### On a schedule

Runs from 7:00 to 20:00 on weekdays:

```bash
schedule() {
  aws application-autoscaling put-scheduled-action --service-namespace ecs \
    --scalable-dimension ecs:service:DesiredCount --resource-id service/default/localess \
    --scheduled-action-name $1 --schedule "$2" --timezone Europe/Zurich \
    --scalable-target-action MinCapacity=$3,MaxCapacity=$3
}
schedule localess-start "cron(0 7 ? * MON-FRI *)" 1
schedule localess-stop "cron(0 20 ? * MON-FRI *)" 0
```

**While it is stopped nothing answers**, the CDN API your sites read included: they get an error for everything their CDN
does not hold. Use it for test installations. The load balancer and the database keep running and are billed.

Remove the schedule with `aws application-autoscaling delete-scheduled-action` (the same namespace, dimension, resource
and name), and set both capacities back to 1.

## Operating

**Change a setting or upgrade.** For an upgrade, [back up](updates.md#backups) first
(`aws rds create-db-snapshot --db-instance-identifier localess-db --db-snapshot-identifier <name>`). Edit
`container.json`, then:

```bash
aws ecs update-express-gateway-service --service-arn arn:aws:ecs:$AWS_REGION:$ACCOUNT:service/default/localess \
  --primary-container file://container.json --monitor-resources
```

The old container keeps answering until the new one is healthy. A changed secret is read by new containers only, so
update the service after changing one.

### Checking the database certificate

Build an image with Amazon's certificates and push it to a registry ECS can read, for example ECR:

```dockerfile
FROM ghcr.io/localess/localess:<version>
ADD --chmod=644 https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /app/rds.pem
```

Use that image in `container.json`, and end `DATABASE_URL` with `?sslmode=verify-full&sslrootcert=/app/rds.pem`. Build it
for the architecture the service runs on (`docker build --platform linux/arm64`).
