# DemoWeb test cases

## 1. Smoke
| ID | Pri | Test case | Steps | Expected | Automation |
|---|---|---|---|---|---|
| W-SMK-01 | P0 | Manager session is valid | Open Home signed in | Home shows, not the sign-in page | A |
| W-SMK-02 | P0 | Every page in the menu loads cleanly | Open each link | No server or page errors | A |
| W-SMK-03 | P0 | Public shop page renders | Open /shop/tenanta | Shop name and contact form show | A |
| W-SMK-04 | P0 | Production is never reached | Open a production address | Blocked | A |
| W-SMK-05 | P0 | A read-only run cannot write | Submit a form | The request is blocked | A |

## 2. Customers
| ID | Pri | Test case | Steps | Expected | Automation |
|---|---|---|---|---|---|
| W-CUS-01 | P1 | List pages at 25 rows | Open Customers | "1-25 of 40" | A |
| W-CUS-02 | P1 | Search filters the list | Search "Customer 07" | One row | A |

## 3. Isolation and responsive
| ID | Pri | Test case | Steps | Expected | Automation |
|---|---|---|---|---|---|
| W-ISO-01 | P0 | API refuses calls without sign-in | GET customers with no auth | 401 | A |
| W-ISO-02 | P0 | Tenant header is required | GET with sign-in, no tenant | 400 | A |
| W-ISO-03 | P0 | One tenant can't see another's customers | Open as Tenant B | Only Tenant B rows | A |
| W-RSP-01 | P1 | No sideways scroll on a phone | Open pages at 390 px | Fits | A |
| W-A11Y-01 | P2 | Screen reader walk | Listen on a real device | Labels read correctly | M |
