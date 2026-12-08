# DemoAPI test cases

## 1. Smoke
| ID | Pri | Test case | Steps | Expected | Automation |
|---|---|---|---|---|---|
| A-SMK-01 | P0 | Health and OpenAPI spec are served | GET both | 200 | A |
| A-SMK-02 | P0 | Owner key works | GET items | 200 | A |
| A-SMK-03 | P0 | Owner session is valid | Open the app | /api/me answers 200 | A |

## 2. Contract
| ID | Pri | Test case | Steps | Expected | Automation |
|---|---|---|---|---|---|
| A-API-01 | P0 | Every documented GET refuses a call with no key | GET each path | 401, standard error | A |
| A-API-02 | P1 | A made-up key is refused | GET with a bad key | 401 | A |
| A-API-03 | P1 | Unknown item is not found | GET a missing item | 404 | A |
| A-RSP-01 | P2 | No sideways scroll on a phone | Open the app at 390 px | Fits | A |
