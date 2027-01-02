-- Append Bundle without changing existing unit values or any records.
ALTER TABLE `indent_item`
  MODIFY COLUMN `uom` ENUM('No','L','Set','Barrel','Mtr','Bundle') NOT NULL;
