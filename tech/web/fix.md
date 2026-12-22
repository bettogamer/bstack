# Fixing a bug in a web application

What the web adds to the `fix` skill. `build.js fix` prints the path of this file: read it
before the reproduction.

## When the reproduction will not fail here

Find what is different where it failed before you stop, in this order:

1. **Their data.** Read the rows and the files of the case where it happened, the way
   `pr-<app>` says the deployed application is read. Most faults that "only happen in
   production" are a value no test has: an empty one, an old one, two that should be one.
2. **Their path.** The role, the device and size, the order of the steps, what was open in
   another tab, the version that is deployed (it may not be the code you are reading).
3. **Their logs**, at the time it happened.
4. **Time and company.** Two requests at once, a retry, a job that runs meanwhile, a clock in
   another zone. Make it fail by forcing the order, not by waiting for it.
