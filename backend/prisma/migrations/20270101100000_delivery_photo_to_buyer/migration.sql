-- Send the driver's delivery photo to the buyer (NOV-8). Additive.
--
-- shop.sendDeliveryPhotoToCustomer: the merchant's own switch, OFF for every shop.
-- order.deliveryPhotoHiddenAt: staff hid this order's photo from the buyer.
--   NULL = not hidden. Staff keep seeing the photo either way.
ALTER TABLE `shop`
  ADD COLUMN `sendDeliveryPhotoToCustomer` BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE `order`
  ADD COLUMN `deliveryPhotoHiddenAt` DATETIME(3) NULL;
