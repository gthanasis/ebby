-- Whether income came from a payer who pays most months (pay), worked out each time payments are sorted. Income from
-- anyone else (a refund, a friend, a one-off) isn't pay unless said so by hand (as_pay). Null: not worked out yet, so
-- income counts as pay, as before.
ALTER TABLE transactions ADD COLUMN regular_pay boolean;
