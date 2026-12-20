-- A one-off payment paid with money moved in from savings (a bike bought with a transfer from the savings account):
-- still spending in its category and in the year, but not against the pay month's budget. Null means not decided,
-- so a payment that looks paid from savings is suggested until it's answered either way.
ALTER TABLE transactions ADD COLUMN from_savings boolean;
