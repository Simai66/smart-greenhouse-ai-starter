#pragma once

#include <algorithm>
#include <cmath>

class Median3 {
 public:
  float add(float value) {
    if (!std::isfinite(value)) {
      count_ = 0;
      return value;
    }

    oldest_ = previous_;
    previous_ = latest_;
    latest_ = value;
    if (count_ < 3) ++count_;
    if (count_ < 3) return value;

    return std::max(std::min(oldest_, previous_),
                    std::min(std::max(oldest_, previous_), latest_));
  }

 private:
  int count_ = 0;
  float oldest_ = 0;
  float previous_ = 0;
  float latest_ = 0;
};
