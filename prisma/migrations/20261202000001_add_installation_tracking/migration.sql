-- Online server: track local installations (first seen, last check-in, reported app version).
ALTER TABLE `businesses`
  ADD COLUMN `installedAt` DATETIME(3) NULL,
  ADD COLUMN `lastSeenAt` DATETIME(3) NULL,
  ADD COLUMN `localVersion` VARCHAR(30) NULL;
