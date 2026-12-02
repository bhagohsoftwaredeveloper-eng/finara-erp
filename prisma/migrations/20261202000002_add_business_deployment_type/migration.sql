-- Operator-set: does the client run in the cloud (hosted) or on a local installation? NULL = not set.
ALTER TABLE `businesses` ADD COLUMN `deploymentType` VARCHAR(10) NULL;
