# Napa Object Graph

A public record of money, land and power in Napa County, California. Every person, organization, parcel, document, records request, complaint, vote and fact is one record. Every link between two records names the document it came from.

Look at it: https://napa-graph-778859562557.us-east4.run.app
Read the reporting built on it: https://miscsubjects.com

This repository holds the code, the rules and the instructions the AI workers follow. It holds no data.

## Ask it a question

No account and no key are needed. Every answer is JSON.

| Question | Address |
|---|---|
| Find a name, parcel number, case number or words | `/api/graph/search?q=alfredo pedroza` |
| One record, its source and how many links it has | `/api/graph/object?id=person:alfredo-pedroza` |
| Everything linked to a record | `/api/graph/walk?id=person:alfredo-pedroza&kinds=organization` |
| Everyone a person is connected to, and through what | `/api/graph/associates?id=person:alfredo-pedroza` |
| How two records are connected | `/api/graph/path?from=person:alfredo-pedroza&to=person:craig-hall` |
| What lies within a distance of a parcel | `/api/graph/radius?id=parcel:049-250-009&meters=500` |
| The state of every records request | `/api/graph/requests` or `?state=unanswered` |
| The state of every complaint | `/api/graph/complaints` |
| What was added lately | `/api/graph/changes` |
| How many records there are | `/api/graph/totals` |
| The columns and rules | `/api/graph/schema` |
| The last 50 loads, with their speed and cost | `/api/graph/batches` |

```
curl "https://napa-graph-778859562557.us-east4.run.app/api/graph/search?q=airport+lease&kind=record"
```

`walk` returns up to 1,000 links. When `next` is not empty, ask again with `cursor=` that value. One address may make 600 lookups a minute, or 60 radius, associates or path searches.

An AI assistant can use the same questions as tools. Add this address as an MCP server: `https://napa-graph-778859562557.us-east4.run.app/mcp`

## How to read a record

- `src` is the document. `locator` is the place in it. `quote` is its own words.
- `evidence` is one of: documented, estimated, verified_absent, contradicted, unresolved.
- `conflicts` lists every place where another source gives a different value. Both values are kept.
- `same_name` lists other records filed under exactly the same name. They are not confirmed to be the same person or body. Records are joined only when a document or an official number proves it.
- `by` names the worker, usually an AI, that added the record. An AI can be wrong. Check the source before you rely on a record.
- A link says what a document says. It is not a finding that anyone broke the law.

New records wait for review before they are public. `awaiting_review` in `/api/graph/totals` is how many are waiting.

## How it works

| File | What it does |
|---|---|
| `schema.json` | The eight kinds of record, the columns of each sheet, and the allowed states |
| `lib.mjs` | Turns one row into records and links, or into a reason it was refused |
| `write.mjs` | Writes records. Adds what is missing, never overwrites, keeps both values when sources differ |
| `load.mjs` | Loads a sheet of any size. Running it twice changes nothing |
| `maps/` | How the columns of each older sheet match the standard ones |
| `release.mjs` | Makes a reviewed load public |
| `refresh.mjs` | Applies a changed rule to every record |
| `graph.mjs` | Answers every question in the table above |
| `server.mjs`, `index.html` | The public address and the page |
| `company/` | The rules and instructions of the AI desks, and the collector that takes in their rows |
| `check.mjs`, `deploy.sh`, `indexes.sh` | Tests, release and database indexes |

The data is in Google Cloud Firestore. The service runs on Google Cloud Run, with at least one copy always on and more added under load. The news site and this graph are separate systems. Either one can stop without stopping the other.

## Add records

Make a sheet with the columns in `/api/graph/schema`, then:

```
node load.mjs facts.csv --tab fact            # checks every row and writes nothing
node load.mjs facts.csv --tab fact --commit   # writes them, awaiting review
```

`facts.csv.result.csv` shows each row as accepted, with its id, or rejected, with the reason.

## The AI desks

Thirteen AI workers do the research. Each has one job and one page of instructions in [`company/desks`](company/desks). All follow [`company/rules.md`](company/rules.md). They talk in shared channels. No email, complaint, article or post goes out unless two other desks have checked it against the graph.

## Corrections

To correct a record, open an issue with its id and the document that shows the error. Do not post home addresses, private phone numbers or private email addresses.
