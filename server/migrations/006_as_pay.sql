-- Whether money that came in counts as pay, said by hand. true: pay that arrived as a transfer (pay sent on from an
-- account at a bank that isn't connected); false: income that wasn't pay (a friend paying back). Null: income counts as
-- pay and nothing else does. What a pay month kept starts from what counts.
ALTER TABLE transactions ADD COLUMN as_pay boolean;
