# Comparing alert rules under a false-alarm limit

## Question

Can a trained detector catch more incidents than a rule that uses the same stage timings, when each policy has to meet the same limit on false pages? Keep the original dashboard, model, simulator and `results.json` unchanged.

## Protocol fixed before evaluation

- Use simulator and logistic weights from the code at [ce6c0ef](https://github.com/mekala27-45/hopmark/commit/ce6c0ef09411c98b090f7010468435247031a804). Model fitting uses seeds 10001 through 10020. The original comparison used 2001 through 2050.
- Select thresholds on seeds **3001 through 3050**. Evaluate the selected thresholds once on **4001 through 4050**. Each split contains 50 replays, 600 injected incidents and 525 scheduled region-hours after the 30-minute warmup. A region-hour is one hour at one site. Count gaps in the scheduled time.
- Allow at most **100 false pages on the entire validation split** per policy, an illustrative average of two per three-region replay. Evaluate every grid point. A higher threshold can break one long alert into several pages. Maximize detections within the limit, then minimize false pages, then prefer a higher cutoff. If none qualifies, mark the policy unavailable. Never adjust a cutoff on the test split.
- Compare a single total latency threshold (210 to 600 ms in steps of 5), total latency divided by the regional warmup median (1.10 to 3.00 in steps of 0.02), a same-stage rule (1.10 to 3.00 in steps of 0.02) and the existing logistic score (0.05 to 0.99 in steps of 0.01). All endpoints are inclusive. Use the same threshold across all three sites per policy.
- For the stage rule, any one stage must exceed or equal its own regional warmup median times the selected multiplier for two consecutive minutes. The other rules also require two consecutive qualifying minutes. Use observed warmup readings only. A missing observation resets persistence. Never page during warmup.
- Within each replay and region, use the original one-to-one event matcher. Count unmatched page starts, including duplicate alerts, as false. Report validation counts, actual test false pages and limit breaches, recall, precision, hit delay, hits by injected stage, and paired outcomes with delays on common detections. The primary comparison is the model against the same-stage rule.
- Both splits use the same synthetic generator. Evidence here is about a controlled replay, with no claim about production performance or a guaranteed cap on future alerts.

## Background

[Google's SRE workbook](https://sre.google/workbook/alerting-on-slos/) discusses precision, recall and time to alert. [The scikit-learn threshold guide](https://scikit-learn.org/stable/modules/classification_threshold.html) explains the risk of selecting a decision threshold on training data. The grids and budget above are choices for this experiment.
