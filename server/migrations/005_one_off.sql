-- A one-off: a big payment the month's budget shouldn't carry. 'savings': paid with money moved in from savings, so
-- it's out of the month's budget and out of what the month kept. 'pay': paid from this month's pay, out of the
-- budget but in what the month kept. 'no': an ordinary payment, stop asking. Null: not answered, so a payment that
-- looks like a one-off is asked about. Either way it stays spending in its category and in the year.
ALTER TABLE transactions ADD COLUMN one_off text CHECK (one_off IN ('savings', 'pay', 'no'));
