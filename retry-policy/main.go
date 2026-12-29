package main

import (
	"fmt"
	"time"
)

func main() {
	fmt.Println("Hello Retry Policy")
	initialDelay := 1 * time.Second
	maxDelay := 10 * time.Second
	attempts := 20

	policy := New(initialDelay, maxDelay, attempts, 2, 50)
	op := func() (string, error) {
		return "", fmt.Errorf("operation error simulation")
	}

	val, cancel := policy.Apply(op)
	time.Sleep(5 * time.Second)
	cancel()
	fmt.Println("Cancelled Retried Operation after 5 seconds")
	fmt.Println("Retried Operation returned", val)

}
