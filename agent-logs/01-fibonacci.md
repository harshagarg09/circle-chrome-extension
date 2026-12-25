# A calculation a model gets wrong on its own

Model: claude-haiku-5-5 · run on 2026-12-25 20:41 UTC · tools used: calculate

### Question

Calculate the sum of the exponential values of the first 6 Fibonacci numbers.

Page: https://maths.example.org/fibonacci

Selected:

> The Fibonacci sequence starts 1, 1, 2, 3, 5, 8, 13: each number is the sum of the two before it.

#### Step 1 (claude-haiku-5-5)

Model: The first 6 Fibonacci numbers are 1, 1, 2, 3, 5, 8, so I'll compute the sum of their exponentials.

Tool call: `calculate({"expression":"sum(exp(fib(1)), exp(fib(2)), exp(fib(3)), exp(fib(4)), exp(fib(5)), exp(fib(6)))"})`

Tool result: `{"expression":"sum(exp(fib(1)), exp(fib(2)), exp(fib(3)), exp(fib(4)), exp(fib(5)), exp(fib(6)))","result":3162.28230282334}`

#### Step 2 (claude-haiku-5-5)

### Answer (after 2 steps)

The sum of the exponentials of the first 6 Fibonacci numbers (1, 1, 2, 3, 5, 8) is about **3162.28**.

This is e¹ + e¹ + e² + e³ + e⁵ + e⁸, which works out to roughly 3162.2823.
