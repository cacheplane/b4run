---
"@b4run/devkit": patch
"create-b4-app": patch
---

The `navlog` template plans on live weather again. NOAA retired the winds-aloft tables it read, so it now takes the winds from NOAA's GFS forecast model, and it says so when no winds are available instead of planning without them. Code now carries the values between its tools: the model passes identifiers, and the filed flight plan is built from the computed navlog.
