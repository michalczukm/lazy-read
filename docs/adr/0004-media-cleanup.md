# Track illustration deletion in D1

D1 and R2 cannot commit changes together. Deletion or retry records the old import's key prefix in the same D1 transaction that retires it. Access stops immediately and later library syncs retry cleanup until R2 confirms deletion.
