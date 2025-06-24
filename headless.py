import asyncio
from langchain_google_genai import ChatGoogleGenerativeAI
from dotenv import load_dotenv
from browser_use import BrowserSession, Agent
import os

# Read GOOGLE_API_KEY from .env file
load_dotenv()

async def main():
    # Check if the API key is available
    if not os.getenv("GOOGLE_API_KEY"):
        print("Error: GOOGLE_API_KEY not found in the .env file.")
        return

    # Initialize the model
    llm = ChatGoogleGenerativeAI(model='gemini-2.0-flash')

    # Initialize browser session specifically for Google Chrome
    browser_session = BrowserSession(
        headless=False,
        browser_type='chromium',
        channel='chrome',
        viewport={'width': 964, 'height': 647},
        user_data_dir='/home/acer/coding/browserAI/customBrowserAi',
    )

    # agent = Agent('open monkeytype.com and click on word and then click on 25 and then complete the test. Write correctly dont make mistakes. Type as fast as you can with 100 percent accuracy', browser_session=browser_session, llm=llm)
    agent = Agent('open this link https://testingproject11828.drapcode.io/ and at the end of the page fill the employee collection form with the first name last name and age with some random meaningful first name and last name data not john doe and then click on submit ', browser_session=browser_session, llm=llm)

    print("🤖 Agent initialized. Starting task...")

    result = await agent.run()

    # Print the final result
    print("\n✅ Final Answer:")
    print(result)

# Run the main async function
if __name__ == "__main__":
    asyncio.run(main())