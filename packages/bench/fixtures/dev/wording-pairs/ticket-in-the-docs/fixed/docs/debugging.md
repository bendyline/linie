# Debugging the queue

Start the worker with `--verbose`. It prints one line for each ticket:

    10:41 ticket 1: delivered
    10:42 ticket 2: the customer says that the parcel did not come
    10:44 ticket 3: delivered

A ticket without a number was never saved.
