# Perkly — Coupon Management System

A full-stack coupon manager built with React, Express, MongoDB Atlas, Docker Compose, Nginx, Ansible and AWS CloudFormation. Administrators manage offers and customers; customers discover offers, calculate discounts and review redemption history.

## What is included

- Registration and login with bcrypt hashes, JWT sessions, customer/admin access checks and request rate limiting.
- Coupon create/edit/delete/activate, category and type filters, search, pagination, validity dates, minimum subtotal, global/per-customer limits and capped percentage/fixed discounts.
- Transaction-backed redemption: the usage counter and redemption record commit together. MongoDB Atlas (replica set) is required.
- Member coupon marketplace: users can save a coupon they own to their wallet, list or remove it, and transfer it to another user. Purchases use clearly labeled demo credits (new accounts start with 100); no real payment is collected.
- User-submitted wallet coupons enter an admin approval queue and cannot be listed until approved. Rejections include a note shown to the submitter.
- Listing coupon codes are hidden from other members until purchase. Perkly cannot validate third-party coupon codes or prevent their use outside this demo, so sellers and buyers should verify terms with the merchant.
- Admin metrics, customer directory, redemption history and customer savings history.
- Multi-stage Docker images, health checks, private Docker network, Nginx reverse proxy, optional Let's Encrypt HTTPS renewal.
- CloudFormation creates a VPC, restricted web security group, encrypted EC2 host and Elastic IP. One Ansible command can provision that stack, install Docker, configure the application and deploy it.

## Architecture

```mermaid
flowchart LR
  Browser --> Nginx[Nginx :80 / :443]
  Nginx --> React[React static app]
  Nginx --> API[Express :4000 on private Docker network]
  API --> Atlas[(MongoDB Atlas)]
  Ansible --> CFN[CloudFormation]
  CFN --> EC2[Ubuntu EC2 + Docker Compose]
  EC2 --> Nginx
```

Only Nginx publishes ports 80 and 443. MongoDB and Express ports are not published. The EC2 security group permits SSH only from the administrator CIDR; Atlas is reached over outbound TLS. The EC2 host has no AWS IAM role because the app does not call AWS APIs.

## Local Docker run

Requirements: Docker Desktop with Compose v2, an Atlas database/DB user, and the development machine's IP allowlisted in Atlas Network Access.

PowerShell:

```powershell
Copy-Item .env.example .env
# Edit .env: set MONGODB_URI and a random JWT_SECRET of at least 32 characters
docker compose up -d --build
docker compose ps
Invoke-WebRequest http://localhost/api/health
```

Bash:

```bash
cp .env.example .env
# Edit .env with MONGODB_URI and JWT_SECRET
docker compose up -d --build
docker compose ps
curl http://localhost/api/health
```

Open http://localhost and register. New accounts are customers. To create the first admin, promote the selected account to `role: "admin"` in the Atlas `users` collection, then sign out and back in. The registration endpoint does not accept a role field.

Operational commands: `docker compose logs -f`, `docker compose down`, `docker compose up -d --build`. The database is Atlas; there is no local MongoDB container or database volume.

## Local development without Compose

Node.js 22 is recommended. Set backend `MONGODB_URI`, `JWT_SECRET` (32+ characters) and `CLIENT_ORIGIN=http://localhost:5173`. Then run:

```bash
cd backend && npm ci && npm start
# in a second terminal
cd frontend && npm ci && npm run dev
```

The Vite development server proxies `/api` to `localhost:4000`.

## Environment variables

| Name | Purpose |
| --- | --- |
| `MONGODB_URI` | Atlas URI including database name |
| `JWT_SECRET` | Random signing key, at least 32 characters |
| `CLIENT_ORIGIN` | Comma-separated allowed browser origins |
| `PORT` | Internal API port, defaults to 4000 |

Keep `.env`, Vault files, AWS credentials and SSH private keys out of source control and logs.

## REST API

All endpoints use `/api`. Protected routes need `Authorization: Bearer <token>`; coupon writes and admin reports require the admin role.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/auth/register` | Register a customer |
| POST | `/auth/login` | Sign in |
| GET | `/auth/profile` | Current account profile |
| GET | `/coupons?search=&category=&type=&status=&page=&limit=` | Coupon list, search and pagination; `status=available` or `expired` |
| GET | `/coupons/categories` | Category filter options |
| GET | `/coupons/:id` | Coupon details |
| POST | `/coupons` | Create coupon (admin) |
| PUT / DELETE | `/coupons/:id` | Edit/delete coupon (admin) |
| PATCH | `/coupons/:id/status` | Activate/deactivate coupon (admin) |
| GET | `/coupons/stats` | Coupon/redemption/customer totals (admin) |
| GET | `/coupons/customers` | Customer directory and savings (admin) |
| POST | `/coupons/apply` | Validate/redeem `{ "code": "SAVE", "subtotal": 100 }` |
| GET | `/coupons/redemptions?page=&limit=` | Redemption history (admin sees all) |
| GET | `/health` | API/database health |

Coupon fields: `code`, `title`, `description`, `category`, `discountType` (`percentage` or `fixed`), `discountValue`, `minPurchase`, optional `maxDiscount`, `startsAt`, `expiresAt`, optional `usageLimit`, `perUserLimit`, `active`. Date-only expiry values remain valid through the selected date. Percentage discounts cannot exceed 100%.

## AWS deployment — one Ansible command

This provisions a new server and deploys the application. AWS and Atlas accounts must already exist. The CloudFormation stack creates billable resources: an EC2 instance, EBS disk and public IPv4 address; the default instance size is `t3.small`. Delete the stack when you no longer need it. Check current AWS prices and your account's free-tier eligibility before creating it.

### Prepare credentials and prerequisites

Run the controller from Linux or WSL2; Ansible's control node must be Unix-like, and WSL is supported ([Ansible control-node guide](https://docs.ansible.com/projects/ansible/latest/installation_guide/)). In WSL, install AWS CLI v2 from AWS's official installer and Ansible with pipx ([AWS CLI installation](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html)):

```bash
sudo apt update && sudo apt install -y curl pipx
curl -fsSL https://awscli.amazonaws.com/v2/install.sh | bash
pipx ensurepath
pipx install --include-deps ansible
```

Restart the WSL shell if `pipx ensurepath` updates PATH. Configure an AWS SSO profile with permission to manage the CloudFormation stack, EC2, VPC/network resources and public SSM AMI parameter. Do not put AWS credentials in this repository.

```bash
aws configure sso --profile coupon-deployer
aws sso login --profile coupon-deployer
export AWS_PROFILE=coupon-deployer
aws sts get-caller-identity
```

Create an EC2 key pair in the AWS region you intend to deploy to. Keep the downloaded private key outside the project and set restrictive permissions in WSL (`chmod 600 /path/to/key.pem`). Prepare an Atlas URI and allowlist the EC2 egress IP after the stack is created, before application health verification.

From the project root in WSL, create and encrypt the deployment secrets:

```bash
cp ansible/group_vars/all/vault.yml.example ansible/group_vars/all/vault.yml
# Edit vault.yml with your Atlas URI and a unique random JWT secret (32+ characters)
ansible-vault encrypt ansible/group_vars/all/vault.yml
```

### Provision and deploy

Change to the `ansible` directory so `ansible.cfg` is loaded, then run this single playbook command:

```bash
cd ansible
ansible-playbook -i inventory.ini site.yml --ask-vault-pass
```

The playbook prompts for AWS region, EC2 key pair name, administrator SSH CIDR (`your.public.ip/32`), local WSL private-key path, stack name, and optional domain/email. It then:

1. Creates the VPC, public subnet, Internet Gateway, restricted security group, encrypted EC2 instance and Elastic IP from `aws/ec2-stack.yml`.
2. Prints the new public IP and pauses so you can allowlist it in Atlas. If you supplied a domain, point its DNS A record at this IP before continuing.
3. Waits for SSH, updates Ubuntu and installs Docker Engine/Compose from Docker's official apt repository.
4. Copies only application source/configuration, writes the production `.env` with mode `0600`, builds the Compose services and checks `/api/health`.
5. If a domain is supplied, requests a Let's Encrypt certificate, switches Nginx to HTTPS, redirects HTTP to HTTPS and schedules certificate renewal. DNS must resolve to the stack's Elastic IP before the run continues. Without a domain, the application is served on HTTP by public IP for demos; use HTTPS before collecting real customer credentials.

Ansible uses your existing local AWS CLI profile for CloudFormation. No AWS credential or MongoDB secret is copied to the server except the encrypted Vault values rendered into its protected `.env`.

The security group never opens port 4000 or MongoDB. To remove the EC2/network resources, run:

```bash
aws cloudformation delete-stack --stack-name perkly-coupon-demo --region YOUR_REGION
```

Confirm deletion completed in CloudFormation. Atlas resources are separate and are not deleted with this stack.

## GitHub Actions

`.github/workflows/ci.yml` runs backend tests, builds the React bundle, validates Compose and builds both Docker images on pull requests and pushes to `main`. After those checks pass, its optional deploy job runs Ansible against the existing EC2 host. Deployment is gated by the repository variable `AWS_DEPLOY_ENABLED=true` and uses a self-hosted Linux runner so SSH remains restricted to your WSL public IP.

### One-time deployment setup

1. In GitHub, open **Settings → Actions → Runners → New self-hosted runner**, choose **Linux x64**, and follow GitHub's setup commands in WSL. Start the runner with `./run.sh` and keep it running while you deploy. The runner checks out the repository and executes Ansible from WSL.
2. In **Settings → Secrets and variables → Actions → Secrets**, add:

   | Secret | Value |
   | --- | --- |
   | `EC2_HOST` | Current public IPv4 of the EC2 instance |
   | `EC2_SSH_PRIVATE_KEY` | Full contents of the EC2 `.pem` private key |
   | `EC2_KNOWN_HOSTS` | Verified SSH host-key line for the current EC2 IP |
   | `ANSIBLE_VAULT_PASSWORD` | Password used to encrypt the Ansible Vault file |
   | `MONGODB_URI` | The Atlas connection URI used by the deployment |
   | `JWT_SECRET` | The production signing secret, at least 32 characters |

   Do not put these values in the workflow or commit them to Git.
3. In **Settings → Secrets and variables → Actions → Variables**, add `AWS_DEPLOY_ENABLED` with value `true`.
4. Keep SSH port 22 restricted to your current WSL public IP (`/32`) in the EC2 security group. The self-hosted runner connects from WSL; do not open SSH to GitHub's public runner ranges.
5. Push to `main` after CI is green to deploy automatically. A manual run is also available in **Actions → Coupon system CI → Run workflow**; select the deploy option.

If the EC2 public IP changes, update `EC2_HOST` and refresh `EC2_KNOWN_HOSTS` for the new address. The workflow creates the encrypted vault file and SSH key only for the run, then removes them during cleanup. The deployment playbook rebuilds Compose services and checks `/api/health` before reporting success.

## Verification

From `backend/`, `npm test` runs the coupon normalization and discount calculation tests. From `frontend/`, `npm run build` checks the production UI bundle. `docker compose config --quiet` validates Compose after creating `.env`. Full API/transaction and public AWS checks require a reachable Atlas replica set and an AWS account.

## Troubleshooting

- Backend health/build: inspect `docker compose logs backend`; verify Atlas URI escaping, cluster status and network allowlist.
- Redemption transaction errors: Atlas replica sets support MongoDB transactions; a standalone local `mongod` does not.
- Browser API/CORS errors: Nginx serves `/api` same-origin; inspect Nginx logs and ensure `CLIENT_ORIGIN` matches the site origin.
- AWS SSH failure: verify key pair region, private key path, administrator public IP CIDR and security-group ingress.
- Let's Encrypt failure: DNS A record must resolve to the EC2 Elastic IP and inbound port 80 must be reachable before the Ansible run.
- Ansible fails on AWS commands: authenticate the AWS CLI in the same WSL session and confirm CloudFormation/EC2/VPC permissions.
