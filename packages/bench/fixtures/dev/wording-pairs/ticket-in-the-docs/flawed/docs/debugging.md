# Debugging the queue

Start the worker with `--verbose`. It prints one line for each ticket:

    10:41 ticket 5520: delivered
    10:42 ticket 5521: Ingrid Halvorsen, Drammen, says her insulin did not come again
    10:44 ticket 5522: delivered

A ticket without a number was never saved.
