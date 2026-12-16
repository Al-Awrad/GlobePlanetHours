const planets = [
    {
        name: 'Saturn',
        symbol: '♄',
        className: 'saturn',
        guidance: 'Time for discipline, structure, and overcoming obstacles'
    },
    {
        name: 'Jupiter',
        symbol: '♃',
        className: 'jupiter',
        guidance: 'Favorable for expansion, wisdom, and good fortune'
    },
    {
        name: 'Mars',
        symbol: '♂',
        className: 'mars',
        guidance: 'Energy for action, courage, and decisive moves'
    },
    {
        name: 'Sun',
        symbol: '☀',
        className: 'sun',
        guidance: 'Leadership, authority, and public recognition'
    },
    {
        name: 'Venus',
        symbol: '♀',
        className: 'venus',
        guidance: 'Love, beauty, harmony, and artistic pursuits'
    },
    {
        name: 'Mercury',
        symbol: '☿',
        className: 'mercury',
        guidance: 'Communication, learning, and intellectual activities'
    },
    {
        name: 'Moon',
        symbol: '🌙',
        className: 'moon',
        guidance: 'Intuition, emotions, and psychic receptivity'
    }
];

// Day rulers (first hour of each day) - using correct traditional planetary hour system
const dayRulers = {
    0: 3, // Sunday - Sun (index 3: Sun)
    1: 6, // Monday - Moon (index 6: Moon)
    2: 2, // Tuesday - Mars (index 2: Mars)
    3: 5, // Wednesday - Mercury (index 5: Mercury)
    4: 1, // Thursday - Jupiter (index 1: Jupiter)
    5: 4, // Friday - Venus (index 4: Venus)
    6: 0  // Saturday - Saturn (index 0: Saturn)
};
function getCurrentPosition() {
    return new Promise((resolve, reject) => {
        if (!navigator.geolocation) {
            reject(new Error('Geolocation not supported'));
            return;
        }

        navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            timeout: 10000,
            maximumAge: 600000
        });
    });
}

// Fetch sunrise/sunset times from API
async function fetchSunriseSunset(latitude, longitude) {
    const apiUrl = `https://api.sunrisesunset.io/json?lat=${latitude}&lng=${longitude}&time_format=24`;

    const response = await fetch(apiUrl, {signal:AbortSignal.timeout(15000)});
    if (!response.ok) {
        throw new Error('Failed to fetch sunrise/sunset data');
    }

    const data = await response.json();
    if (data.status !== 'OK') {
        throw new Error('Invalid response from sunrise/sunset API');
    }

    return {
        sunrise: data.results.sunrise,
        sunset: data.results.sunset
    };
}
function parseTime(timeString) {
    const [hours, minutes] = timeString.split(':').map(Number);
    return hours * 60 + minutes;
}

// Get the day index based on astronomical day
function getAstronomicalDayIndex(currentTime, sunrise, sunset, weekday) {
    const calendarDate = currentLocalTime || new Date();
    let calendarDayIndex = weekday ?? calendarDate.getDay(); // 0 = Sunday, 1 = Monday, etc.

    if (currentTime >= sunrise && currentTime < sunset) {
        // Daytime: use today's calendar day
        return calendarDayIndex;
    } else if (currentTime >= sunset) {
        // After sunset: still today's astronomical day (same day continues into night)
        return calendarDayIndex;
    } else {
        // Before sunrise (past midnight): we're still in yesterday's astronomical day
        return (calendarDayIndex + 6) % 7;
    }
}
function hourAt(currentTime, sunrise, sunset, weekday) {
    // Get astronomical day index
    const dayIndex = getAstronomicalDayIndex(currentTime, sunrise, sunset, weekday);

    let isDaytime, hourIndex;

    if (currentTime >= sunrise && currentTime < sunset) {
        // Daytime hour
        isDaytime = true;
        const dayDuration = (sunset - sunrise) / 12;
        hourIndex = Math.floor((currentTime - sunrise) / dayDuration);
        hourIndex = Math.min(hourIndex, 11);
    } else {
        // Nighttime hour
        isDaytime = false;
        const nightDuration = (24 * 60 - (sunset - sunrise)) / 12;
        let timeFromSunset;

        if (currentTime >= sunset) {
            timeFromSunset = currentTime - sunset;
        } else {
            timeFromSunset = (24 * 60 - sunset) + currentTime;
        }

        hourIndex = Math.floor(timeFromSunset / nightDuration);
        hourIndex = Math.min(hourIndex, 11);
    }

    // Calculate planet
    const baseIndex = dayRulers[dayIndex];
    let planetIndex;

    if (isDaytime) {
        planetIndex = (baseIndex + hourIndex) % 7;
    } else {
        planetIndex = (baseIndex + 12 + hourIndex) % 7;
    }

    const planet = planets[planetIndex];
    return {planet, hourIndex, isDaytime, dayIndex};
}
document.getElementById('original').textContent = `How the Global Planetary Hours Map Works:

🌍 The Earth is divided into 24 zones (12 day, 12 night)
🌅 The bright line shows YOUR current planetary hour position
🎨 Each zone is colored by its ruling planet
📅 The sequence changes daily (Sun rules Sunday, Moon rules Monday, etc.)
⏰ Each zone represents approximately 1 hour of Earth's rotation
🔮 Click any zone to see its planetary guidance

📍 GET LOCATION: Detects your coordinates and gets local sunrise/sunset times
🕐 UPDATE TIME: Refreshes current time and updates your position on the map
👤 The terminator line moves to show YOUR current planetary hour zone
✨ Your current zone is highlighted with a golden border and "YOUR HOUR" label

The day side starts with the daily ruler planet and follows the traditional planetary hour sequence. The night side continues the sequence from hour 13-24. When you provide your location, the map adjusts to show exactly where you are in the global planetary hour cycle!`;
