package main

import (
	"context"
	"crypto/rand"
	"fmt"
	"math"
	"math/big"
	"time"
)

type RetryPolicy struct {
	// handle for cancelling infligh operation
	ctx context.Context
	// the amount of time to wait before the first retry attempt kicks in
	initialDelay time.Duration

	// the exponential backoff algorithm uses the exponential formular(f(x) = a + b^x) which
	// increases time expoentially base on the multiplicative value(b), @maxDelay
	// puts a cap on the delay
	maxDelay time.Duration

	// The number of times client wants to retry before reporting an error or success
	// the value excludes the first call which failed
	maxAttempts int

	// the multiplicative value. this value describe the rate of increase in time interval between the
	// time each retry attempt. Ideally, the retry will increase always by this value but the presence
	// of @maxDelay puts a hard limit on the rate of increase. Ideally, this number should be "2"
	increaseFactor int

	// to deal with synchronisation problem when the retry policy is run concurrently across nodes
	// and prevent the thundering herd problem, we introduce @JitterRatio to randomise the interval
	// in which the operation occurs
	jitterRatio int64
}

func New(initialDelay, maxDelay time.Duration, maxAttempt, increaseFactor int, jitterRatio int64) *RetryPolicy {
	if jitterRatio < 1 || jitterRatio > 100 {
		panic("jitterRatio must be between 1 & 100")
	}
	policy := &RetryPolicy{
		initialDelay:   initialDelay,
		maxDelay:       maxDelay,
		maxAttempts:    maxAttempt,
		increaseFactor: increaseFactor,
		jitterRatio:    jitterRatio,
		ctx:            context.Background(),
	}

	return policy
}

func (rp *RetryPolicy) Apply(op func() (string, error)) (string, context.CancelFunc) {
	ctx, cancel := context.WithCancel(rp.ctx)
	var val string
	var err error

	val, err = op()
	if err == nil {
		return val, cancel
	}

	initDelay := rp.initialDelay.Abs().Milliseconds()
	maxDelay := rp.maxDelay.Abs().Milliseconds()
	attempts := rp.maxAttempts
	baseValue := rp.increaseFactor
	jitterRatio := rp.jitterRatio

loop:
	for i := range attempts {
		// f(x) = a + b^x
		// where f(x) == time(t) == delay
		backoff := math.Min(float64(initDelay+int64(math.Pow(float64(baseValue), float64(i)))), float64(maxDelay))
		// we are using a ratio which will be a floating point number between 0 & 1, so it makes sense to MULTIPLY
		// the backoff by the jitterRatio. We could also make it an int between 1 & 100 and then ADD it to the
		// backoff instead
		fmt.Printf("Backoff %f\n", backoff)
		jitter, _ := rand.Int(rand.Reader, big.NewInt(jitterRatio))
		fmt.Println("jitter", jitter)

		delay := float64(jitter.Int64()) + backoff
		fmt.Printf("Waiting for %f seconds before next call\n", delay)
		// time.Sleep(time.Duration(delay))
		select {
		case <-time.After(time.Duration(delay)):
			val, err = op()
			if err == nil {
				break loop
			}
		case <-ctx.Done():
			fmt.Println("Operation aborted")
		}

	}

	return val, cancel
}
