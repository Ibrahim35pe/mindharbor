# Backup & recovery
Stop the server (or snapshot the volume), copy `data/` (SQLite DB + workspaces).
Restore by placing `data/` back and starting the server. Docker: back up the
`mindharbor-data` volume.
