# Hopmark

**The request took 320 ms. The alert rule fires at 330 ms. Is everything fine?**

In the Newark replay, HTTP alone took 241 ms. That is more than twice its usual time. The other stages were fast enough to hide the slowdown from the total latency rule.

[Open the replay](https://mekala27-45.github.io/hopmark/) · [Compare four detectors](https://mekala27-45.github.io/hopmark/compare.html) · [See the evaluation](results.json) · [Read the detector](model.js)

**Follow-up experiment** · [How many incidents can each detector catch under the same false-alarm limit?](docs/alert-budget.md#results) On 600 fresh synthetic incidents, the model caught 464 and a rule that watched each stage separately caught 289. Both exceeded the limit on the test set.

Try seed **42** at **65%**. Select the Newark HTTP incident starting at **00:48 UTC**. At 00:50 the model alerts and the fixed rule stays quiet. Next, look at the Singapore DNS delay at 00:39 that the model missed. Move the threshold to see which calls change and export the full replay as CSV.

The request waterfall plots DNS, TCP, TLS and HTTP sequentially. Blue segments are measured durations in the synthetic replay. Gold segments form a reference request from the median of each stage during that region’s first 30 minutes, excluding missing probes. It is a composite, so its total can differ from the median request time. Toggle **Warmup** to hide the reference. The displayed margin compares one request with 330 ms. The rule needs two consecutive qualifying requests to alert.

Use the two alert lanes below the traces to compare active model (ML) and fixed (330) alerts. Drag the cursor or use the left and right arrows. **Zoom 1h** centers a one-hour window near the selected minute. In the incident log, choose **Policies disagree** to find events caught by only one policy. Focus the chart and press **[** or **]** to move through that selection across all regions. The filter leaves scores and exports unchanged.

All traces are synthetic. The dashboard runs locally in the browser. It sends no probes and requires no credentials.

## Run it

Use Node.js 22.13 or later. There are no dependencies to install.

```sh
git clone https://github.com/mekala27-45/hopmark.git
cd hopmark
npm start
```

Open [the dashboard](http://127.0.0.1:4173/) or request [the same replay as JSON](http://127.0.0.1:4173/api/replay?seed=42&threshold=0.65). The local read-only API accepts an integer seed from 1 through 9999 and a model threshold from 0 through 1. It returns minute readings, injected incidents, matched alert episodes and metrics. GitHub Pages runs the same engine entirely in the browser.

```sh
npm run check     # test behavior and reproduce the saved results
npm run evaluate  # print the full comparison including misses by stage
npm run budget    # select cutoffs on validation replays and score a separate test set
```

## What the experiment found

I used the same 50 simulated replays for all three policies. Each contains four hours of observations from three regions with one sample per minute. Across 36,000 readings, 810 probes were missing. All 600 injected incidents count, even during gaps.

| Policy | Caught | Missed | False alerts | Precision | Recall | Mean delay for hits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Total at least 330 ms | 306 | 294 | 369 | 45.3% | 51.0% | 2.97 min |
| Total at least 1.35 times the regional median | 365 | 235 | 446 | 45.0% | 60.8% | 2.43 min |
| Logistic regression at 0.65 | 438 | 162 | 80 | 84.6% | 73.0% | 2.69 min |

**The tradeoff is visible in the matched incidents.** The model caught 176 incidents the fixed rule missed, but lost 44 that the rule caught. On the 262 incidents both caught, the model averaged 2.68 minutes and the fixed rule 2.63. Comparing the unpaired delay averages alone would suggest the opposite.

HTTP was the weakest stage. The model caught 83 of 162 HTTP incidents versus 135 of 144 DNS incidents. A small HTTP delay can look like a normal burst in demand. That is the first failure mode I would investigate with an independent trace.

## How the replay works

1. [Generate](telemetry.js) regional DNS, TCP, TLS and HTTP durations with jitter, recurring load, isolated spikes and missing observations. Insert one delayed stage per incident for 5 to 20 minutes. Ground truth stays available for scoring when a probe goes missing.
2. [Score](model.js) each stage against its region's median from a 30-minute incident-free warmup. Features capture the two largest positive log ratios and how much excess persists on the same stage over two and three minutes. Only current and past measurements enter the prediction. A gap clears the recent history.
3. [Alert](engine.js) after two consecutive qualifying observations in the same region. Suppress pages during warmup. The displayed phase has the largest ratio to its reference. It is a diagnostic hint, not proof of cause.
4. [Evaluate](evaluate.js) contiguous alert episodes. The first page that starts inside an incident in the same region earns one detection. Duplicate pages and pages that started before onset count as false alerts. Delay runs from injection to that first matching page.

Training uses an L2-regularized logistic model fit on the observed minutes of seeds 10001 through 10020. Evaluation uses seeds 2001 through 2050. The demo defaults to seed 42. The tests check label independence, prefix invariance, missing probes, regional isolation, duplicate pages and API behavior.

The simulator supplies both training and evaluation distributions. These results cannot establish real outage rates, production precision or causal attribution. The dashboard keeps the original illustrative thresholds. The [separate threshold study](docs/alert-budget.md) uses unseen simulation seeds. Testing on independent real traffic remains open.

## Background

[Cloudflare's 2026 Radar review](https://blog.cloudflare.com/radar-2026-year-in-review/) separates a service becoming unreachable from a wider network outage. [Grafana's synthetic monitoring guide](https://grafana.com/docs/grafana-cloud/observe-and-act/testing/synthetic-monitoring/) describes the external view of service health. Hopmark uses neither provider's telemetry. It lets you replay the same timing change under different alert policies.

[MIT license](LICENSE)
