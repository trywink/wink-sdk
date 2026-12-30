#pragma once

#include <string_view>
#include <cmath>

namespace WinkConnection
{
    inline float PulseOffset(double Seconds, bool Compact)
    {
        return float(-std::cos(Seconds * 3.141592653589793 / 1.35) * (Compact ? 2 : 4));
    }

    enum class State { Unknown, Offline, Online, Checking, Inactive, Echo, Ready };
    struct Nodes { State Cloud, Computer, Agent; };

    // Rest hides the last known light. Waiting for the agent still confirms the computer.
    inline Nodes Path(std::string_view Activity, std::string_view Light, bool Outdated)
    {
        if (Activity == "resting" || Light == "checking" || Light.empty())
            return {State::Unknown, State::Unknown, State::Unknown};
        if (Outdated || Activity == "offline" || Light == "red")
            return {State::Offline, State::Unknown, State::Unknown};
        if (Light == "orange") return {State::Online, State::Offline, State::Unknown};
        if (Light == "waitingForStatus") return {State::Online, State::Online, State::Checking};
        if (Light == "yellow") return {State::Online, State::Online, State::Inactive};
        if (Light == "echo") return {State::Online, State::Online, State::Echo};
        if (Light == "green") return {State::Online, State::Online, State::Ready};
        return {State::Unknown, State::Unknown, State::Unknown};
    }
}
