# Azure deployment (live)
URL: https://tripsphere-4225fe.indiasouthcentral.cloudapp.azure.com (API under `/api/v1`)

Resources: resource group `tripsphere-rg` (indiasouthcentral), VM `tripsphere-vm` (Standard_B2als_v2, Ubuntu 24.04, 4 GB swap), public IP with DNS label. NSG: 80/443 public, 22 from the operator IP only. Caddy provides Let's Encrypt TLS; only Caddy publishes ports.

Secrets live in `~/tripsphere/.env` on the VM (never in git). Traveler demo password is public; staff passwords come from `STAFF_PASSWORD`.

## Redeploy
```bash
git archive --format=tar.gz -o ts.tgz HEAD
scp -i ~/.ssh/tripsphere_azure ts.tgz azureuser@<host>:~/
ssh -i ~/.ssh/tripsphere_azure azureuser@<host> 'tar -xzf ts.tgz -C tripsphere && cd tripsphere && sudo docker compose -f docker-compose.yml -f docker-compose.azure.yml up -d --build'
```
Keep `SEED_DEMO=0`: seeding truncates all data.

## SSH stopped working?
Your IP changed: `az network nsg rule update -g tripsphere-rg --nsg-name tripsphere-vmNSG -n ssh-myip --source-address-prefixes <ip>/32`

## Cost control
`az vm deallocate -g tripsphere-rg -n tripsphere-vm` (start again with `az vm start`). Disk and public IP still bill while deallocated. Remove everything: `az group delete -n tripsphere-rg`.

## Not done
Scheduled backups, external monitoring/alerting, CI-driven deployment, custom domain.
