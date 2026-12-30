import type { SampleCategory, SampleProgram } from '../types/execution';

export const SAMPLE_CATEGORY_ORDER: readonly SampleCategory[] = [
  'Loops',
  'Recursion',
  'References',
  'Hash Map',
  'Sorting',
  'OOP',
  'Exceptions',
];

export const SAMPLE_PROGRAMS: readonly SampleProgram[] = [
  {
    id: 'factorial',
    filename: 'factorial.py',
    title: 'Recursive Factorial',
    summary: 'Follow a function as it calls itself to calculate 4 factorial.',
    focusHint: 'Inspect Call Stack frames and return values as recursion unwinds.',
    category: 'Recursion',
    code: `def factorial(n):
    if n <= 1:
        return 1
    sub = factorial(n - 1)
    result = n * sub
    return result

value = 4
print(f"Computing factorial({value})")
answer = factorial(value)
print(f"Result: {answer}")`,
  },
  {
    id: 'fibonacci',
    filename: 'fibonacci.py',
    title: 'Recursive Fibonacci',
    summary: 'Explore branching recursion where each call spawns two smaller subproblems.',
    focusHint: 'Compare left and right recursive branches in the Call Stack and Flowchart.',
    category: 'Recursion',
    code: `def fib(n):
    if n <= 1:
        return n
    left = fib(n - 1)
    right = fib(n - 2)
    return left + right

target = 4
result = fib(target)
print(f"fib({target}) = {result}")`,
  },
  {
    id: 'fizzbuzz',
    filename: 'fizzbuzz.py',
    title: 'FizzBuzz Loop',
    summary: 'Step through loop iterations, modulo expressions, and branching conditionals.',
    focusHint: 'Open Expressions to see short-circuit “and” evaluation.',
    category: 'Loops',
    recommendedView: 'expressions',
    code: `outputs = []
for n in range(1, 10):
    if n % 3 == 0 and n % 5 == 0:
        label = "FizzBuzz"
    elif n % 3 == 0:
        label = "Fizz"
    elif n % 5 == 0:
        label = "Buzz"
    else:
        label = str(n)
    outputs.append(label)

print(", ".join(outputs))`,
  },
  {
    id: 'aliasing',
    filename: 'aliasing.py',
    title: 'Aliasing vs. Copying',
    summary: 'See why mutating an alias changes the original list while a slice copy stays isolated.',
    focusHint: 'Open Memory to spot shared vs. copied list objects and hex addresses.',
    category: 'References',
    recommendedView: 'memory',
    code: `original = [10, 20]
alias = original
copy = original[:]

alias.append(30)
copy.append(99)

print("original:", original)
print("alias:", alias)
print("copy:", copy)`,
  },
  {
    id: 'linked-cycle',
    filename: 'linked_cycle.py',
    title: 'Linked Nodes & Cycle',
    summary: 'Build connected class instances, a shared tuple, and a circular reference.',
    focusHint: 'Open Memory to trace mutual cycle edges and the self-referencing list.',
    category: 'References',
    recommendedView: 'memory',
    code: `class Node:
    def __init__(self, value):
        self.value = value
        self.next = None

first = Node("A")
second = Node("B")
coords = (3, 7)

first.next = second
second.next = first

ring = [coords]
ring.append(ring)
print("Cycle ready:", first.value, "->", first.next.value)`,
  },
  {
    id: 'two-sum',
    filename: 'two_sum.py',
    title: 'Two Sum Lookup',
    summary: 'Inspect dictionary heap mutations and list aliasing across a search loop.',
    focusHint: 'Step into two_sum to watch seen mutate and nums alias numbers.',
    category: 'Hash Map',
    code: `def two_sum(nums, target):
    seen = {}
    for index, num in enumerate(nums):
        need = target - num
        if need in seen:
            return [seen[need], index]
        seen[num] = index
    return []

numbers = [2, 7, 11, 15]
goal = 9
pair = two_sum(numbers, goal)
print(f"Pair indices: {pair}")`,
  },
  {
    id: 'insertion-sort',
    filename: 'insertion_sort.py',
    title: 'Insertion Sort',
    summary: 'Watch elements shift in place inside a nested loop until the list is sorted.',
    focusHint: 'Watch mutated slots in Variable Memory or Memory Graph on each shift.',
    category: 'Sorting',
    code: `def insertion_sort(items):
    for i in range(1, len(items)):
        key = items[i]
        j = i - 1
        while j >= 0 and items[j] > key:
            items[j + 1] = items[j]
            j -= 1
        items[j + 1] = key
    return items

data = [5, 2, 4, 1, 3]
print("Before:", data)
insertion_sort(data)
print("After:", data)`,
  },
  {
    id: 'bank-account',
    filename: 'bank_account.py',
    title: 'Bank Account Class',
    summary: 'Trace object initialization, method calls, guarded withdrawals, and instance state.',
    focusHint: 'Inspect the Account instance and history list in Memory Graph.',
    category: 'OOP',
    recommendedView: 'memory',
    code: `class BankAccount:
    def __init__(self, owner, balance=0):
        self.owner = owner
        self.balance = balance
        self.history = []

    def deposit(self, amount):
        self.balance += amount
        self.history.append(("+", amount))

    def withdraw(self, amount):
        if amount > self.balance:
            self.history.append(("denied", amount))
            return False
        self.balance -= amount
        self.history.append(("-", amount))
        return True

acct = BankAccount("Ada", 100)
acct.deposit(50)
ok = acct.withdraw(40)
denied = acct.withdraw(200)
print(acct.owner, acct.balance, ok, denied)`,
  },
  {
    id: 'safe-divide',
    filename: 'safe_divide.py',
    title: 'Division Error Trace',
    summary: 'See how uncaught exceptions highlight the failing line and preserve the call stack.',
    focusHint: 'Jump to the final step to inspect the preserved call stack and traceback.',
    category: 'Exceptions',
    code: `def compute_ratio(total, count):
    ratio = total / count
    return ratio

samples = [120, 0]
print("Starting ratio batch")
first = compute_ratio(samples[0], 4)
print(f"First ratio: {first}")
second = compute_ratio(samples[0], samples[1])
print(f"Second ratio: {second}")`,
  },
];

export const DEFAULT_SAMPLE_ID = 'factorial';

export function getSampleById(id: string): SampleProgram {
  return SAMPLE_PROGRAMS.find((program) => program.id === id) ?? SAMPLE_PROGRAMS[0]!;
}
