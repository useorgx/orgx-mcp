# Privacy filter

A small, separate Worker that finds names, street addresses and leftover secrets
in text, so OrgX can remove them before it stores or shows what an agent sent.

It runs in a Cloudflare container that wakes for a request and stops a minute
after the last one. The container has no internet access. Nothing here writes
the text down or logs it, and it is never sent to a model provider.

OrgX removes keys, emails, phone numbers and card numbers by pattern first.
This service catches what no pattern can.

## The two maskers

| Model | License | Finds |
| --- | --- | --- |
| [OpenAI Privacy Filter](https://github.com/openai/privacy-filter), 4-bit | Apache 2.0 | names, addresses, secrets |
| [dslim/bert-base-NER](https://huggingface.co/dslim/bert-base-NER), 8-bit ([ONNX copy](https://huggingface.co/Xenova/bert-base-NER)) | MIT | names |

Both revisions are pinned in `container/models.mjs` and baked into the image.

## What it misses

On 100 made-up sentences, masked the way OrgX does it, 97 came out with no name
left. The word joining was corrected against these same sentences, so expect
real text to do somewhat worse. The three misses were two first names written
in lowercase on their own ("priya") and a surname in capitals. It also missed
one of three street addresses.

It does not know that a business plan is confidential, and OpenAI says its
filter is not an anonymization tool. Limited access and short storage protect
that text, not this service.

## Size and speed

Measured in the container on 2 vCPU, 2026-12-28: about 1.3 GiB of memory, 2
seconds to load, 0.8 seconds for 1,800 characters and 6 seconds for 14,000.
Waking on Cloudflare itself is logged as `wakeMs` with every request.

## Use

`POST https://privacy-filter.useorgx.com/v1/find` with a bearer token and
`{"texts": ["..."]}` returns `{"spans": [{"label": "private_person", "text": "..."}]}`.
Any failure returns an error, and OrgX then does not store the text.

The token is an HMAC of `ORGX_INTERNAL_SECRET`, worked out by the deploy
workflow and by the OrgX app, so there is no extra secret to keep in step.

## Test and deploy

```sh
npm ci && (cd container && npm ci) && npm run check   # needs Docker
```

`.github/workflows/privacy-filter.yml` checks pull requests and deploys on
merge, only when something here changes. The Cloudflare API token needs
permission to edit Containers.
