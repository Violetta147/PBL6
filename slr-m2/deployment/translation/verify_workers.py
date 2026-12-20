"""Compare warm loopback workers using the previously audited latency CSV."""
import argparse
import csv
import json
import math
from statistics import median
from time import perf_counter
from urllib.request import Request, urlopen


def draft(port, ids):
    req = Request(f'http://127.0.0.1:{port}/draft', data=json.dumps({'ids': ids}).encode(),
                  headers={'Content-Type': 'application/json'})
    start = perf_counter()
    with urlopen(req, timeout=10) as response:
        result = json.load(response)
    return result, round(1000 * (perf_counter() - start), 3)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('csv')
    parser.add_argument('--reference', type=int, default=8770)
    parser.add_argument('--candidate', type=int, default=8771)
    parser.add_argument('--output', required=True)
    args = parser.parse_args()
    ports = [args.reference, args.candidate]
    if ports[0] == ports[1]:
        parser.error('The two ports must differ')
    with open(args.csv, encoding='utf-8-sig') as source:
        rows = list(csv.DictReader(source))
    if not rows or any(r['group'] not in {'validation', 'v6_dev', 'time_dev', 'vit5_dev'} for r in rows):
        parser.error('Expected validation and diagnostic rows only')
    for port in ports:
        for row in rows[:4]:
            draft(port, json.loads(row['ids']))
    timings = {port: [] for port in ports}
    differences = abstains = 0
    with open(args.output, 'w', encoding='utf-8-sig') as out:
        writer = csv.writer(out)
        writer.writerow(['id', 'reference_ms', 'candidate_ms', 'reference', 'candidate', 'same'])
        for i, row in enumerate(rows):
            replies = {}
            for port in ports[::1 if i % 2 else -1]:
                replies[port], ms = draft(port, json.loads(row['ids']))
                timings[port].append(ms)
            a, b = (replies[p] for p in ports)
            abstains += b['status'] == 'abstain'
            differences += a != b or a.get('text', a['status']) != row['output']
            writer.writerow([row['id'], *(timings[p][-1] for p in ports),
                             json.dumps(a, ensure_ascii=False), json.dumps(b, ensure_ascii=False), a == b])
    for port, ms in timings.items():
        print(port, 'median, p95 (ms)', median(ms), sorted(ms)[math.ceil(.95 * len(ms))-1])
    print(len(rows), 'turns,', abstains, 'abstentions,', differences, 'differences')
    if differences:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
