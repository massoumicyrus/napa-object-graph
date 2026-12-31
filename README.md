# Napa Object Graph

A database, a website and a team of AI models. The database holds what is known about money, land and power in Napa County, California. The website shows it. The models fill the one and write for the other. One person controls the models.

- Search the database: https://napa.miscsubjects.com
- Read the stories: https://miscsubjects.com/newsroom
- The whole design, with pictures: [SPEC.pdf](SPEC.pdf)
- What is left to do, divided into sessions, and the open questions: [WORK.md](WORK.md)

This repository holds code. It holds no data.

## The database

Everything in it is one of eight kinds of thing: a person, an organization, a place, a document, an event, a fact, a records request or a complaint. Every thing has its own page, and the pages are linked to each other.

No account and no key are needed. Every answer is JSON.

| Question | Address |
|---|---|
| Find a name, a parcel number, a case number or words | `/api/graph/search?q=alfredo pedroza` |
| One page | `/api/graph/object?id=person:alfredo-pedroza` |
| Everything linked to it | `/api/graph/walk?id=person:alfredo-pedroza&kinds=organization` |
| Everybody a person is connected to, and through what | `/api/graph/associates?id=person:alfredo-pedroza` |
| How two pages are connected | `/api/graph/path?from=person:alfredo-pedroza&to=person:craig-hall` |
| What lies near a parcel | `/api/graph/radius?id=parcel:049-250-009&meters=500` |
| Every records request, every complaint | `/api/graph/requests`, `/api/graph/complaints` |
| What was added lately, and how much there is | `/api/graph/changes`, `/api/graph/totals` |

```
curl "https://napa.miscsubjects.com/api/graph/search?q=airport+lease&kind=record"
```

`walk` gives up to 1,000 links at a time. When `next` is not empty, ask again with `cursor=` that value.

An AI assistant can use the same questions as tools. Add this address as an MCP server: `https://napa.miscsubjects.com/mcp`

How it behaves:

- Any part of a name finds everybody who carries it.
- A search reads every record, also the last page of a long document, and answers in milliseconds.
- When two papers print two amounts, the page shows both.
- A row goes in whatever it leaves out.
- A row with `corrects: yes` puts the right value in the place of the wrong one.
- Whatever a model deletes, hides or cuts short comes back within seconds.

## The models

Each role has its own model and its own system prompt: a writer, one for pictures and video, one for social posts. The owner has one page, made for a phone, to change a prompt, which company's model it is and what it may use, to talk to it, and to see what it did. The writer decides by its prompt whether to post a story. The code is in [`agents`](agents).

## The code

| File | What it does |
|---|---|
| `server.mjs`, `graph.mjs`, `index.html` | The public address, the answers and the page |
| `find.mjs` | The search index: one file made from the database every night. Without it the search asks the database |
| `schema.json`, `lib.mjs`, `write.mjs`, `load.mjs` | The eight kinds, and how a row goes in |
| `maps/` | How the columns of older sheets fit |
| `guard.mjs`, `lock.sh`, `lock-test.mjs` | Puts back what was removed |
| `agents/` | The owner's page and the program that runs the models |
| `newsroom.mjs`, `slack.mjs`, `slack-door/` | Stories to the website, talk to Slack |
| `company/rules.md`, `laws.mjs` | The laws of the graph |
| `twins.mjs`, `refresh.mjs`, `clean.mjs`, `audit.mjs` | Repairs |
| `check.mjs`, `deploy.sh`, `indexes.sh` | Check and release |

Put rows in: `node load.mjs facts.csv --tab fact` shows what would happen, and `--commit` writes.
